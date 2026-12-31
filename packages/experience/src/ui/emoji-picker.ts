/**
 * After the icon picker of Parasol UI (https://github.com/TomFrankly/parasolui, MIT): its `SourceGrid` with emoji alone,
 * for a page without Svelte. The search, the keys and the rows in view are worked out by the kit's own code.
 */
import {
  comboboxProps,
  listKey,
  openOffset,
  optionProps,
  searchNames,
  watchPointerIntent,
  windowOfTops,
  type Attributes,
  type GridKey,
} from '@parasolui/ui';
import { element } from './dom.ts';
import { EMOJI, isSameEmoji, type Emoji } from './emoji-list.ts';
import { beside, closeOutside, focusedBeside, roomOf, type Box } from './popup.ts';

export interface EmojiPickerOptions {
  host: HTMLElement;
  /** What it is for, as in "Icon of the drawer Garden". */
  label: string;
  /** The one in use. */
  chosen?: string;
  /** Where to stand beside in the window, asked again and again; null for the middle. */
  anchor(): Box | null;
  pick(emoji: string): void;
  onClose(): void;
}

/** px, as those below. A tile is at least this wide, and fills its share of the row. */
const TILE = 36;
const TILE_FOR_FINGERS = 44;
const GAP = 2;
const PAD = 8;
const HEAD = 30;
/** Lists fade out at their ends. */
const FADE = 24;
/** It is not made lower than this to stand above or below what it is about. */
const LEAST = 230;
/** Below this width of the host it is a sheet at the bottom. */
const NARROW = 560;
const LIST = 'emoji';
const FONT = "24px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";

/** Those that this device can draw: a system knows the emoji of its own time. */
let known: typeof EMOJI | undefined;
function drawable(): typeof EMOJI {
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) return EMOJI;
  pen.font = FONT;
  const width = (text: string) => pen.measureText(text).width;
  // Nobody has a picture for this one. Without a difference in width there is no telling.
  const missing = width('\u{1FAFF}');
  if (missing === width('😀')) return EMOJI;
  return EMOJI.map(({ label, emoji }) => ({
    label,
    emoji: emoji.filter(({ emoji }) => width(emoji) !== missing),
  }));
}

type Row = { head: string } | { start: number; end: number };

/** A search over a grid of emoji. The focus stays in the search, which names the tile that the arrow keys are at. */
export class EmojiPicker {
  readonly #options: EmojiPickerOptions;
  readonly #element = element('div', { class: 'emoji-picker', role: 'dialog' });
  readonly #search = element('input', {
    type: 'search',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'Search emoji',
  });
  readonly #clear = element(
    'button',
    { type: 'button', class: 'clear', 'aria-label': 'Clear the search' },
    '×',
  );
  readonly #scroller = element('div', {
    class: 'results',
    role: 'region',
    tabindex: 0,
    'aria-label': 'Emoji found',
  });
  readonly #list = element('div', { id: LIST, role: 'listbox', tabindex: -1 });
  readonly #none = element('p', { role: 'status' });
  readonly #abort = new AbortController();
  readonly #before: Element | null;
  readonly #isTouch = matchMedia('(pointer: coarse)').matches;
  readonly #pointer: ReturnType<typeof watchPointerIntent>;
  readonly #size: { width: number; height: number } = { width: 0, height: 0 };
  #groups: typeof EMOJI = [];
  #found: Emoji[] = [];
  #rows: Row[] = [];
  #tops: number[] = [];
  #columns = 1;
  #tile = TILE;
  /** The rows that are there, by their place in `#rows`. */
  readonly #drawn = new Map<number, HTMLElement>();
  #active = -1;
  /** Whether a key has put it there. */
  #byKey = false;
  #frame = 0;
  #place = '';

  constructor(options: EmojiPickerOptions) {
    this.#options = options;
    const { host, label } = options;
    const picker = this.#element;
    picker.setAttribute('aria-label', label);
    this.#list.setAttribute('aria-label', label);
    this.#scroller.append(this.#list, this.#none);
    picker.append(element('div', { class: 'search' }, this.#search, this.#clear), this.#scroller);
    host.append(picker);
    this.#before = focusedBeside(picker);

    const { signal } = this.#abort;
    closeOutside(picker, () => this.close(false), signal);
    this.#search.addEventListener('input', () => this.#find(), { signal });
    this.#clear.addEventListener('click', () => this.#empty(), { signal });
    this.#scroller.addEventListener('scroll', () => this.#draw(), { signal, passive: true });
    picker.addEventListener('keydown', (event) => this.#onKey(event), { signal });
    picker.addEventListener('keyup', (event) => event.stopPropagation(), { signal });
    // The search keeps the focus.
    this.#list.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
    this.#list.addEventListener('click', (event) => this.#pick(indexOf(event.target)), { signal });
    this.#pointer = watchPointerIntent(this.#list, {
      rows: '[role="option"]',
      onhover: (tile) => this.#activate(indexOf(tile), false),
    });

    this.#stand();
    this.#measure();
    this.#find();
    const observer = new ResizeObserver(() => this.#measure());
    observer.observe(this.#scroller);
    signal.addEventListener('abort', () => {
      observer.disconnect();
      this.#pointer.destroy();
      cancelAnimationFrame(this.#frame);
    });
    // With fingers it would bring up a keyboard over the grid.
    (this.#isTouch ? this.#scroller : this.#search).focus({ preventScroll: true });
  }

  /** @param refocus gives the focus back to what had it */
  close(refocus = true): void {
    if (this.#abort.signal.aborted) return;
    this.#abort.abort();
    const had = this.#element.contains(focusedBeside(this.#element));
    this.#element.remove();
    if ((refocus || had) && this.#before instanceof HTMLElement)
      this.#before.focus({ preventScroll: true });
    this.#options.onClose();
  }

  /** The label moves with the camera, and a sheet with the keyboard. */
  #stand(): void {
    this.#frame = requestAnimationFrame(() => this.#stand());
    const { host, anchor } = this.#options;
    const room = roomOf(host);
    const isSheet = host.clientWidth < NARROW;
    const anchored = anchor();
    this.#element.toggleAttribute('data-sheet', isSheet);
    const most = isSheet ? 0.6 * room.height : anchored ? roomBeside(anchored, room) : room.height;
    this.#element.style.maxHeight = `${Math.floor(most)}px`;
    const { offsetWidth: width, offsetHeight: height } = this.#element;
    const box = anchored ?? {
      left: room.left + (room.width - width) / 2,
      top: room.top + (room.height - height) / 2,
      width: 0,
      height: 0,
    };
    const { left, top } = isSheet
      ? { left: room.left + (room.width - width) / 2, top: room.top + room.height - height }
      : beside({ width, height }, box, room);
    const around = host.getBoundingClientRect();
    const place = `${Math.round(left - around.left)}px ${Math.round(top - around.top)}px`;
    if (place !== this.#place) this.#element.style.translate = this.#place = place;
  }

  #find(): void {
    const query = this.#search.value.trim();
    this.#clear.hidden = !this.#search.value;
    const all = (known ??= drawable());
    this.#groups = query
      ? [
          {
            label: '',
            emoji: searchNames(
              all.flatMap(({ emoji }) => emoji),
              query,
            ),
          },
        ]
      : all;
    const found = (this.#found = this.#groups.flatMap(({ emoji }) => emoji));
    this.#none.textContent = found.length ? '' : 'No results';
    this.#pointer.setIdle();
    this.#arrange();
    const { chosen } = this.#options;
    const at =
      query || !chosen
        ? 0
        : Math.max(
            0,
            this.#found.findIndex(({ emoji }) => isSameEmoji(emoji, chosen)),
          );
    this.#active = found.length ? at : -1;
    this.#byKey = false;
    this.#scroller.scrollTop = openOffset({
      tops: this.#tops,
      row: this.#rowOf(at),
      viewport: this.#size.height,
      height: this.#height,
      fade: FADE,
    });
    this.#draw();
  }

  #measure(): void {
    const { clientWidth: width, clientHeight: height } = this.#scroller;
    if (width === this.#size.width && height === this.#size.height) return;
    Object.assign(this.#size, { width, height });
    const least = this.#isTouch ? TILE_FOR_FINGERS : TILE;
    const inside = width - 2 * PAD;
    this.#columns = Math.max(1, Math.floor((inside + GAP) / (least + GAP)));
    this.#tile = Math.max(1, (inside - (this.#columns - 1) * GAP) / this.#columns);
    this.#arrange();
    this.#draw();
  }

  #arrange(): void {
    this.#drawn.clear();
    this.#list.replaceChildren();
    this.#rows = [];
    this.#tops = [];
    let top = PAD / 2;
    let at = 0;
    const add = (row: Row, height: number) => {
      this.#rows.push(row);
      this.#tops.push(top);
      top += height;
    };
    for (const { label, emoji } of this.#groups) {
      if (label) add({ head: label }, HEAD);
      const end = at + emoji.length;
      for (; at < end; at += this.#columns)
        add({ start: at, end: Math.min(end, at + this.#columns) }, this.#tile + GAP);
      at = end;
    }
    this.#tops.push(top);
    this.#list.style.height = `${this.#found.length ? this.#height : 0}px`;
  }

  get #height(): number {
    return this.#tops.at(-1)! + PAD / 2;
  }

  #rowOf(index: number): number {
    return this.#rows.findIndex((row) => 'start' in row && index >= row.start && index < row.end);
  }

  /** Only the rows in view are there. */
  #draw(): void {
    const { start, end } = windowOfTops(this.#scroller.scrollTop, this.#size.height, this.#tops, 4);
    for (const [at, row] of this.#drawn)
      if (at < start || at >= end) {
        row.remove();
        this.#drawn.delete(at);
      }
    for (let at = start; at < end; at++) {
      if (this.#drawn.has(at)) continue;
      const row = this.#rowElement(this.#rows[at]!, this.#tops[at]!);
      this.#drawn.set(at, row);
      this.#list.append(row);
    }
    this.#mark();
  }

  #rowElement(row: Row, top: number): HTMLElement {
    const node =
      'head' in row
        ? element('div', { class: 'heading', 'aria-hidden': 'true' }, row.head)
        : element(
            'div',
            { class: 'tiles', role: 'presentation' },
            ...this.#found
              .slice(row.start, row.end)
              .map((emoji, i) => this.#tileOf(emoji, row.start + i)),
          );
    node.style.top = `${top}px`;
    if ('start' in row) {
      node.style.gridTemplateColumns = `repeat(${this.#columns}, ${this.#tile}px)`;
      node.style.gridAutoRows = `${this.#tile}px`;
    }
    return node;
  }

  #tileOf({ emoji, label }: Emoji, index: number): HTMLElement {
    const { chosen } = this.#options;
    const props = optionProps(LIST, index, {
      selected: index === this.#active,
      setsize: this.#found.length,
    });
    const tile = element('div', { ...props, title: label, 'data-index': index }, emoji);
    tile.setAttribute('aria-label', label);
    if (chosen && isSameEmoji(chosen, emoji)) tile.setAttribute('aria-current', 'true');
    return tile;
  }

  #mark(): void {
    this.#list.toggleAttribute('data-keys', this.#byKey);
    let isDrawn = false;
    for (const tile of this.#list.querySelectorAll('[role="option"]')) {
      const isActive = indexOf(tile) === this.#active;
      isDrawn ||= isActive;
      tile.setAttribute('aria-selected', String(isActive));
    }
    set(
      this.#search,
      comboboxProps({
        listId: LIST,
        activeIndex: isDrawn ? this.#active : -1,
        label: 'Search emoji',
      }),
    );
  }

  #activate(index: number, byKey: boolean): void {
    if (index < 0 || index >= this.#found.length) return;
    this.#active = index;
    this.#byKey = byKey;
    if (byKey) this.#reveal(index);
    this.#draw();
  }

  #reveal(index: number): void {
    const row = this.#rowOf(index);
    const [top, bottom] = [this.#tops[row]!, this.#tops[row + 1]!];
    const { scrollTop } = this.#scroller;
    const { height } = this.#size;
    if (top - FADE < scrollTop) this.#scroller.scrollTop = Math.max(0, top - FADE);
    else if (bottom + FADE > scrollTop + height) this.#scroller.scrollTop = bottom + FADE - height;
  }

  /** Where an arrow key goes: along, or to the same column of the next row. */
  #step(key: GridKey): number {
    const at = this.#active;
    if (key === 'ArrowLeft') return Math.max(0, at - 1);
    if (key === 'ArrowRight') return Math.min(this.#found.length - 1, at + 1);
    const step = key === 'ArrowDown' ? 1 : -1;
    const from = this.#rowOf(at);
    const here = this.#rows[from];
    if (!here || !('start' in here)) return at;
    for (let i = from + step; i >= 0 && i < this.#rows.length; i += step) {
      const row = this.#rows[i]!;
      if ('start' in row) return Math.min(row.end - 1, row.start + at - here.start);
    }
    return at;
  }

  #empty(): void {
    this.#search.value = '';
    this.#find();
    this.#search.focus({ preventScroll: true });
  }

  #onKey(event: KeyboardEvent): void {
    // The cabinet has its own use for these keys.
    event.stopPropagation();
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      if (this.#search.value) this.#empty();
      else this.close();
    }
    if (event.target !== this.#search || event.key === 'Escape') return;
    const wanted = listKey(event, {
      active: Math.max(0, this.#active),
      count: this.#found.length,
      typed: this.#search.value !== '',
      mac: /Mac|iPhone|iPad/.test(navigator.platform),
      pageRows: () =>
        Math.max(1, Math.floor(this.#size.height / (this.#tile + GAP)) - 1) * this.#columns,
      grid: (key) => this.#step(key),
    });
    if (!wanted) return;
    event.preventDefault();
    if ('to' in wanted) this.#activate(wanted.to, true);
    else this.#pick(this.#active);
  }

  #pick(index: number): void {
    const found = this.#found[index];
    if (!found) return;
    this.close();
    this.#options.pick(found.emoji);
  }
}

/** The most height for something above or below an anchor, unless there is so little room that it had better be beside. */
function roomBeside(anchor: Box, room: Box): number {
  const above = anchor.top - PAD - room.top;
  const below = room.top + room.height - (anchor.top + anchor.height) - PAD;
  const most = Math.max(above, below);
  return most < LEAST ? room.height : most;
}

const indexOf = (target: EventTarget | null): number =>
  Number((target as Element).closest<HTMLElement>('[data-index]')?.dataset.index ?? -1);

function set(node: Element, attributes: Attributes): void {
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined) node.removeAttribute(name);
    else node.setAttribute(name, String(value));
  }
}
