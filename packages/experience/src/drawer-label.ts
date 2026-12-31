import type { FilingTag } from '@turner/library';
import type { FilingCabinet } from './filing-cabinet.ts';
import { DYES, type TitleDraft, type TitleField } from './ui/title-field.ts';

export interface DrawerLabelOptions {
  field: TitleField;
  cabinet: FilingCabinet;
  /** Null for a drawer that nobody uses yet. */
  drawerId: string | null;
  /** Puts it where the drawers come from. Rejects once the reader has been told why it cannot be done. */
  create(tag: { title: string; color?: string; icon?: string }): Promise<FilingTag>;
  rename(id: string, title: string): Promise<void>;
  /** It is in the cabinet, or cannot be written on any longer. */
  onEnd(): void;
}

/** The card of a drawer while the reader writes on it. */
export class DrawerLabel {
  readonly #options: DrawerLabelOptions;
  #over = false;
  #isBusy = false;
  #typed: TitleDraft | undefined;
  #icon: string | undefined;

  constructor(options: DrawerLabelOptions) {
    this.#options = options;
    const { field, cabinet, drawerId } = options;
    const text = cabinet.titleOf(drawerId);
    field.begin({
      label: drawerId === null ? 'Name of the new drawer' : `Name of the drawer ${text}`,
      text,
      // Drawers one after the other are not to be alike.
      ...(drawerId === null && { color: DYES[cabinet.drawerCount % DYES.length]!.color }),
      change: (typed) => {
        this.#typed = typed;
        this.#show();
      },
      done: (title, color) => void this.#file(title, color),
      cancel: () => cabinet.back(),
    });
  }

  /** What is on it is on its way to where the drawers come from. */
  get isBusy(): boolean {
    return this.#isBusy;
  }

  /** The emoji chosen for a drawer that nobody uses yet. */
  get icon(): string | undefined {
    return this.#icon;
  }

  setIcon(emoji: string): void {
    if (this.#over || this.#isBusy) return;
    this.#icon = emoji;
    this.#show();
  }

  /** The reader has gone elsewhere. */
  leave(): void {
    if (this.#over) return;
    this.#over = true;
    this.#options.field.end();
    this.#options.cabinet.setLabelDraft(null);
    this.#options.onEnd();
  }

  #show(): void {
    if (!this.#typed || this.#over) return;
    const { text, selection, color } = this.#typed;
    this.#options.cabinet.setLabelDraft({
      drawerId: this.#options.drawerId,
      text,
      selection,
      ...(color && { color }),
      ...(this.#icon && { icon: { emoji: this.#icon } }),
    });
  }

  async #file(title: string, color: string | undefined): Promise<void> {
    const { field, cabinet, drawerId, create, rename } = this.#options;
    let id = drawerId;
    const icon = this.#icon;
    field.busy = this.#isBusy = true;
    try {
      if (id === null)
        ({ id } = await create({ title, ...(color && { color }), ...(icon && { icon }) }));
      else if (title !== cabinet.titleOf(id)) await rename(id, title);
    } catch {
      if (this.#over) return;
      field.busy = this.#isBusy = false;
      field.focus();
      return;
    }
    if (this.#over) return;
    this.leave();
    cabinet.goTo(id);
  }
}
