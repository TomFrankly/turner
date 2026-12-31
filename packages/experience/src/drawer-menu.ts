import type { DrawerLabel } from './drawer-label.ts';
import type { FilingCabinet } from './filing-cabinet.ts';
import type { MenuRequest } from './furniture.ts';
import { ContextMenu, type MenuEntry } from './ui/context-menu.ts';
import type { EmojiPicker } from './ui/emoji-picker.ts';

export interface DrawerMenuOptions {
  host: HTMLElement;
  cabinet: FilingCabinet;
  /** The card that is being written on. */
  label(): DrawerLabel | undefined;
  /** Gives a drawer another icon, and tells the reader if it cannot be done. */
  setIcon(drawerId: string, emoji: string): void;
  tell(message: string): void;
}

/** What can be done with a drawer where it stands, and the choice of its icon. One of them is open at a time. */
export class DrawerMenu {
  readonly #options: DrawerMenuOptions;
  #open: ContextMenu | EmojiPicker | undefined;
  /** Counts what has been asked for, as the picker takes a moment to load. */
  #asked = 0;

  constructor(options: DrawerMenuOptions) {
    this.#options = options;
  }

  show({ drawerId, x, y, by }: MenuRequest): void {
    const { host, cabinet } = this.#options;
    this.close();
    const { names, icons } = cabinet.offers;
    const entries: MenuEntry[] = [
      ...(names ? [{ label: 'Rename', run: () => void cabinet.write(drawerId) }] : []),
      ...(icons ? [{ label: 'Change icon', run: () => void this.pickIcon(drawerId) }] : []),
    ];
    if (!entries.length) return;
    this.#open = new ContextMenu({
      host,
      label: `Drawer ${cabinet.titleOf(drawerId)}`,
      entries,
      at: { x, y },
      by,
      onClose: () => (this.#open = undefined),
    });
  }

  /** @param drawerId null for the drawer that is being named */
  async pickIcon(drawerId: string | null): Promise<void> {
    const { host, cabinet, label, setIcon, tell } = this.#options;
    if (label()?.isBusy) return;
    this.close();
    const asked = this.#asked;
    let picker: typeof import('./ui/emoji-picker.ts');
    try {
      picker = await import('./ui/emoji-picker.ts');
    } catch (error) {
      console.warn(error);
      return tell('The icons could not be fetched.');
    }
    if (asked !== this.#asked) return;
    const icon = drawerId === null ? label()?.icon : cabinet.iconOf(drawerId);
    this.#open = new picker.EmojiPicker({
      host,
      label:
        drawerId === null
          ? 'Icon of the new drawer'
          : `Icon of the drawer ${cabinet.titleOf(drawerId)}`,
      ...(icon && { chosen: icon }),
      anchor: () => cabinet.cardOnScreen(drawerId),
      pick: (emoji) => {
        if (drawerId !== null) setIcon(drawerId, emoji);
        else label()?.setIcon(emoji);
      },
      onClose: () => (this.#open = undefined),
    });
  }

  /** The reader goes elsewhere. */
  close(): void {
    this.#asked++;
    this.#open?.close();
  }
}
