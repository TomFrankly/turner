import type { FilingTag } from '@turner/library';
import type { FilingCabinet } from './filing-cabinet.ts';
import { DYES, type TitleField } from './ui/title-field.ts';

export interface DrawerLabelOptions {
  field: TitleField;
  cabinet: FilingCabinet;
  /** Null for a drawer that nobody uses yet. */
  drawerId: string | null;
  /** Puts it where the drawers come from. Rejects once the reader has been told why it cannot be done. */
  create(tag: { title: string; color?: string }): Promise<FilingTag>;
  rename(id: string, title: string): Promise<void>;
  /** It is in the cabinet, or cannot be written on any longer. */
  onEnd(): void;
}

/** The card of a drawer while the reader writes on it. */
export class DrawerLabel {
  readonly #options: DrawerLabelOptions;
  #over = false;

  constructor(options: DrawerLabelOptions) {
    this.#options = options;
    const { field, cabinet, drawerId } = options;
    const text = cabinet.titleOf(drawerId);
    field.begin({
      label: drawerId === null ? 'Name of the new drawer' : `Name of the drawer ${text}`,
      text,
      // Drawers one after the other are not to be alike.
      ...(drawerId === null && { color: DYES[cabinet.drawerCount % DYES.length]!.color }),
      change: ({ text, selection, color }) =>
        cabinet.setLabelDraft({ drawerId, text, selection, ...(color && { color }) }),
      done: (title, color) => void this.#file(title, color),
      cancel: () => cabinet.back(),
    });
  }

  /** The reader has gone elsewhere. */
  leave(): void {
    if (this.#over) return;
    this.#over = true;
    this.#options.field.end();
    this.#options.cabinet.setLabelDraft(null);
    this.#options.onEnd();
  }

  async #file(title: string, color: string | undefined): Promise<void> {
    const { field, cabinet, drawerId, create, rename } = this.#options;
    let id = drawerId;
    field.busy = true;
    try {
      if (id === null) ({ id } = await create({ title, ...(color && { color }) }));
      else if (title !== cabinet.titleOf(id)) await rename(id, title);
    } catch {
      if (this.#over) return;
      field.busy = false;
      field.focus();
      return;
    }
    if (this.#over) return;
    this.leave();
    cabinet.goTo(id);
  }
}
