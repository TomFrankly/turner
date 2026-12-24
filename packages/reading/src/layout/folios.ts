import type { LaidOutBook, PageStarts, TocEntry } from '@turner/core';

/** What the interface needs to know about a layout: everything but the glyphs. */
export interface LayoutSummary {
  pageCount: number;
  /** Printed folio of each page, null where the page carries none. */
  folios: (string | null)[];
  toc: TocEntry[];
  trim: LaidOutBook['trim'];
  /** Where in the text every page starts. Layouts made elsewhere may not say. */
  starts?: PageStarts;
}

export function summarize(book: LaidOutBook): LayoutSummary {
  return {
    pageCount: book.pages.length,
    folios: book.pages.map((page) => page.folio),
    toc: book.toc,
    trim: book.trim,
    ...(book.starts ? { starts: book.starts } : {}),
  };
}

/**
 * Page numbers as a reader would cite them. Books leave the number off some pages (chapter openings,
 * blanks) but those pages still count, so their numbers follow from their neighbours.
 */
export class Folios {
  readonly #names: (string | null)[];
  readonly #indexByName = new Map<string, number>();

  constructor(folios: readonly (string | null)[]) {
    this.#names = [...folios];
    const infer = (from: number, step: 1 | -1) => {
      for (let i = from; i >= 0 && i < folios.length; i += step) {
        const neighbour = this.#names[i - step];
        if (this.#names[i] !== null || !neighbour || !/^\d+$/.test(neighbour)) continue;
        const value = Number(neighbour) + step;
        if (value >= 1) this.#names[i] = String(value);
      }
    };
    // Backwards first: an unnumbered opening page takes its number from the page that follows.
    infer(folios.length - 2, -1);
    infer(1, 1);
    this.#names.forEach((name, index) => {
      if (name && !this.#indexByName.has(name)) this.#indexByName.set(name, index);
    });
  }

  nameOf(pageIndex: number): string | null {
    return this.#names[pageIndex] ?? null;
  }

  indexOf(name: string): number | undefined {
    return this.#indexByName.get(name.trim().toLowerCase());
  }

  /** "36–37", or whichever side of the spread is numbered. */
  describeSpread(leavesTurned: number): string | null {
    const left = this.nameOf(2 * leavesTurned - 1);
    const right = this.nameOf(2 * leavesTurned);
    if (left && right) return `${left}–${right}`;
    return left ?? right;
  }
}

/** The contents entry that a page falls under. */
export function sectionAt(toc: readonly TocEntry[], pageIndex: number): TocEntry | undefined {
  return toc.findLast((entry) => entry.pageIndex <= pageIndex);
}

/** "Chapter VI" for a chapter known only by its number; other headings speak for themselves. */
export function headingOf({ label }: TocEntry): string {
  return /^([ivxlcdm]+|\d+)$/i.test(label) ? `Chapter ${label}` : label;
}
