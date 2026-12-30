/** Unicode's order. Each emoji is `character|name|other words`. */
export const emoji: { notice: string; groups: { label: string; emoji: string[] }[] };

export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
/** What a key asks for, or null if it is not for the list. */
export function listKey(
  event: KeyboardEvent,
  list: {
    active: number;
    count: number;
    typed: boolean;
    mac: boolean;
    pageRows(): number;
    grid?(key: GridKey): number;
  },
): { to: number } | { choose: 'here' | 'apart' } | null;

export type Attributes = Record<string, string | number | undefined>;
export function comboboxProps(options: {
  listId: string;
  /** -1 for none. */
  activeIndex: number;
  expanded?: boolean;
  label?: string;
}): Attributes;
export function optionProps(
  listId: string,
  index: number,
  options: { selected: boolean; disabled?: boolean; setsize?: number; posinset?: number },
): Attributes;

/** Tells of rows under the pointer only once that has really moved. */
export function watchPointerIntent(
  node: HTMLElement,
  options: {
    rows?: string;
    onhover?(row: HTMLElement, event: MouseEvent): void;
    onidle?(idle: boolean): void;
  },
): { readonly idle: boolean; setIdle(): void; destroy(): void };

export interface Named {
  name: string;
  words?: readonly string[];
  tags?: readonly string[];
}
export function wordsOf(text: string): string[];
/** Best first; all in order for an empty query. */
export function searchNames<T extends Named>(
  items: readonly T[],
  query: string,
  limit?: number,
): T[];

/** @param tops where each row begins, and at last where they all end */
export function windowOfTops(
  scrollTop: number,
  viewport: number,
  tops: readonly number[],
  overscan?: number,
): { start: number; end: number };
/** Where to scroll to at first, so that a row can be seen. */
export function openOffset(options: {
  tops: readonly number[];
  row: number;
  viewport: number;
  height: number;
  fade?: number;
}): number;
