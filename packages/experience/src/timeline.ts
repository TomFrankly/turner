import type { TocEntry } from '@turner/core';
import { headingOf, sectionAt, type Folios, type LayoutSummary } from '@turner/reading';

/** What the pages open at some point of the timeline are called. */
export interface PlaceName {
  /** The chapter's heading, or what else the pages are. Empty when nothing is known. */
  chapter: string;
  /** Numbers as printed: "vi", "36–37". Empty for pages without. */
  folio: string;
}

export interface Tick {
  /** The page that the chapter begins on. */
  page: number;
  /** Place on the line, from 0 to 1. */
  at: number;
}

/** Chapters closer together than this, in pixels, make a comb rather than a guide. */
const TICKS_APART = 8;
/** How near the pointer must come to a chapter's start to be drawn to it, in pixels. */
const DRAWN_WITHIN = 5;

/** Pages that belong to no section; the layout names them `@` and the kind of page. */
const PARTS: Record<string, string> = {
  '@half-title': 'Half title',
  '@title': 'Title page',
  '@copyright': 'Copyright',
  '@contents': 'Contents',
  '@colophon': 'Colophon',
  // Any other blank counts with the page after it.
  '@blank': 'End of the book',
};

/**
 * The book as a line from its first page to its last, measured in leaves turned. Moving along it, naming
 * what lies there and going there all begin with `pageAt`, so that they cannot disagree. Where only one
 * page is in view, half a leaf leads to the page on its back.
 */
export class Timeline {
  readonly length: number;
  readonly step: number;
  readonly #lastPrinted: number;

  constructor(
    readonly summary: LayoutSummary,
    readonly folios: Folios,
    readonly singlePage = false,
  ) {
    const { pageCount } = summary;
    this.length = singlePage ? (pageCount - 1) / 2 : pageCount / 2;
    this.step = singlePage ? 0.5 : 1;
    this.#lastPrinted = summary.folios.findLastIndex((folio) => folio !== null);
  }

  /** The page to go to for a distance along the line, given in leaves. */
  pageAt(leaves: number): number {
    const nearest = Math.round(leaves / this.step) * this.step;
    return Math.max(0, Math.min(2 * nearest, this.summary.pageCount - 1));
  }

  /** How far along the line a page lies, in leaves. */
  leavesTo(page: number): number {
    return this.singlePage ? page / 2 : Math.ceil(page / 2);
  }

  /** The same, from 0 to 1. */
  shareOf(page: number): number {
    return this.leavesTo(page) / (this.length || 1);
  }

  /** The starts of chapters, with those of the parts first to be kept if a line this wide cannot hold all. */
  ticks(width: number): Tick[] {
    const kept: Tick[] = [];
    const byDepth = [...this.summary.toc].sort((a, b) => a.depth - b.depth);
    for (const { pageIndex: page } of byDepth) {
      const at = this.shareOf(page);
      if (kept.every((tick) => Math.abs(tick.at - at) * width >= TICKS_APART))
        kept.push({ page, at });
    }
    return kept.sort((a, b) => a.at - b.at);
  }

  /** The page to go to for a pointer `x` pixels along a line `width` pixels wide. */
  pageUnder(x: number, width: number, ticks: readonly Tick[]): number {
    const nearest = [...ticks].sort(
      (a, b) => Math.abs(a.at * width - x) - Math.abs(b.at * width - x),
    )[0];
    if (nearest) {
      const gaps = ticks
        .filter((tick) => tick !== nearest)
        .map((tick) => Math.abs(tick.at - nearest.at) * width);
      // Most of the way from one chapter to the next has to stay within reach.
      const reach = Math.min(DRAWN_WITHIN, Math.min(...gaps) / 6);
      if (Math.abs(nearest.at * width - x) <= reach) return nearest.page;
    }
    return this.pageAt((x / width) * this.length);
  }

  /** What the reader will find open on going to a page. */
  nameOf(page: number): PlaceName {
    const leaf = Math.ceil(page / 2);
    const open = (this.singlePage ? [page] : [2 * leaf - 1, 2 * leaf]).filter(
      (each) => each >= 0 && each < this.summary.pageCount,
    );
    // The text goes before what faces it, and the right-hand page before the left.
    const text = open.filter((each) => !this.#partAt(each));
    const shown = text.length > 0 ? text : open;
    return { chapter: this.#chapterAt(shown.at(-1)!), folio: this.#numbersOf(shown) };
  }

  #chapterAt(page: number): string {
    const part = this.#partAt(page);
    if (part !== undefined) return part;
    if (this.#isBlank(page)) return 'Blank page';
    const { toc } = this.summary;
    const section = sectionAt(toc, page);
    if (section) return headingOf(section);
    return toc.length > 0 ? 'Front matter' : '';
  }

  #numbersOf(pages: readonly number[]): string {
    const names = pages.map((page) => this.#numberOf(page)).filter((name) => name !== null);
    const [first, second] = names;
    if (!first || !second) return first ?? '';
    // "x–1" would look like a mistake.
    return `${first}${isArabic(first) === isArabic(second) ? '–' : ', '}${second}`;
  }

  #numberOf(page: number): string | null {
    // Counting on from the last number would give one to pages that are outside the count.
    const { starts, folios } = this.summary;
    const counted = starts ? this.#partAt(page) === undefined : page <= this.#lastPrinted;
    return counted ? this.folios.nameOf(page) : (folios[page] ?? null);
  }

  #sectionId(page: number): string | undefined {
    const { starts } = this.summary;
    return starts?.sections[starts.section[page]!];
  }

  /** What a page outside the text is, undefined for the text itself. */
  #partAt(page: number): string | undefined {
    const id = this.#sectionId(page);
    return id?.startsWith('@') ? (PARTS[id] ?? '') : undefined;
  }

  /** A blank is counted with the section that begins after it. */
  #isBlank(page: number): boolean {
    const id = this.#sectionId(page);
    const entry: TocEntry | undefined =
      id === undefined ? undefined : this.summary.toc.find(({ sectionId }) => sectionId === id);
    return entry !== undefined && entry.pageIndex > page;
  }
}

/** "page 36", "pages 36–37", or nothing. */
export function inWords({ folio }: PlaceName): string {
  return folio && `${/[–,]/.test(folio) ? 'pages' : 'page'} ${folio}`;
}

const isArabic = (folio: string): boolean => /^\d+$/.test(folio);
