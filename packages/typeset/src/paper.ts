import type { LaidOutBook, PageKind } from '@turner/core';
import type { PageInk } from './ink.ts';

import type { BookStyle, PageMetrics } from './style.ts';

export type Paper = 'plain' | 'ruled' | 'dotted';

/** Lines or dots on every page that text is written on, and on those left empty. Lengths are points. */
export interface Ruling {
  kind: Exclude<Paper, 'plain'>;
  /** Height of the first line on the page. */
  first: number;
  spacing: number;
}

/** What this package adds to a layout for its own painter. */
export interface TypesetBook extends LaidOutBook {
  ruling?: Ruling;
  /** Colours that belong to the writing. */
  ink?: Partial<PageInk>;
}

/** Pages with display type that keeps to no lines. */
const UNRULED: ReadonlySet<PageKind> = new Set([
  'half-title',
  'title',
  'copyright',
  'dedication',
  'part',
  'colophon',
]);

export const isRuled = (kind: PageKind): boolean => !UNRULED.has(kind);

export function rulingOf(
  { paper, fontSize }: BookStyle,
  { firstBaseline, leading }: PageMetrics,
): Ruling | undefined {
  if (paper === 'plain') return undefined;
  // Letters stand just clear of the line rather than on top of it.
  return { kind: paper, first: firstBaseline + 0.08 * fontSize, spacing: leading };
}
