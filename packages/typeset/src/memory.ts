import type { Page } from '@turner/core';
import type { PageCarets } from './carets.ts';
import type { FlowBlock, PlannedPage } from './paginate.ts';
import type { Paragraph, ParagraphShape, Steady } from './paragraph.ts';
import type { Steps } from './steps.ts';
import type { StyledRun } from './text.ts';

/** Part of the text of a block that is set as a paragraph of its own: what stands between two forced breaks. */
export interface Source {
  block: string;
  piece: number;
}

export interface Remembered {
  paragraph: Paragraph;
  /** Changes whenever the paragraph would be drawn differently. */
  stamp: string;
  /** The number of lines to keep to. */
  count?: number;
}

interface Kept {
  key: string;
  paragraph: Paragraph;
  stamp: string;
  count: number;
}

export interface MadePage {
  page: Page;
  carets: PageCarets;
}

/** Holds what one layout after another has asked for, and forgets what the last did not. */
class Shelf<T> {
  #old = new Map<string, T>();
  #new = new Map<string, T>();

  get(key: string): T | undefined {
    const found = this.#new.get(key) ?? this.#old.get(key);
    if (found !== undefined) this.#new.set(key, found);
    return found;
  }

  set(key: string, value: T): void {
    this.#new.set(key, value);
  }

  turn(): void {
    this.#old = this.#new;
    this.#new = new Map();
  }
}

interface SectionPlan {
  /** What each block looked like, and in how many lines it was set. */
  looks: string[];
  lines: (number | undefined)[];
  planned: PlannedPage[];
}

/** What the setting of a book remembers from one edit to the next. */
export class LayoutMemory {
  /** The block with the caret in it; see `UpdateOptions`. */
  writing: string | undefined;
  /** Whether a book of this length has a half-title and the like, which typing should not bring about. */
  slim: boolean | undefined;
  /** Set once the book has been laid out for the first time. */
  opened = false;
  /** Sections that opened with an initial then. None is added while one writes. */
  readonly initials = new Set<string>();
  readonly #steady: boolean;
  readonly #paragraphs = new Shelf<Remembered>();
  readonly #pages = new Shelf<MadePage>();
  readonly #made = new Shelf<object>();
  /** How each paragraph was set last. */
  #last = new Map<string, Kept>();
  #next = new Map<string, Kept>();
  readonly #names = new WeakMap<Paragraph, { key: string; stamp: string }>();
  readonly #plans = new Map<string, SectionPlan>();
  #count = 0;

  /** `steady` if paragraphs are set at rest as they are during the writing. */
  constructor(steady: boolean) {
    this.#steady = steady;
  }

  /** Call after each layout. */
  turn(): void {
    // How paragraphs are set at rest is wanted again when the writing stops.
    if (this.writing === undefined) this.#paragraphs.turn();
    this.#pages.turn();
    this.#made.turn();
    this.#last = this.#next;
    this.#next = new Map();
  }

  /** The paragraph as it was set before if nothing about it has changed, or a new one from `compose`. */
  *paragraph(
    runs: readonly StyledRun[],
    shape: ParagraphShape,
    final: boolean,
    source: Source | undefined,
    compose: (steady?: Steady) => Steps<Paragraph>,
  ): Steps<Remembered> {
    const { measure, align, hyphenate, left } = shape;
    // An initial is at most three lines deep, and nothing else changes the indent further down.
    const lefts = [0, 1, 2, 3, 1e6].map(left);
    const key = JSON.stringify([runs, measure, align, hyphenate, lefts, final]);
    if ((this.writing !== undefined || this.#steady) && source) {
      const last = this.#last.get(nameOf(source));
      if (last?.key === key) return last;
      const text = runs.map((run) => run.text).join('');
      return this.#remember(key, yield* compose({ starts: last ? standing(last, text) : [] }));
    }
    const known = this.#paragraphs.get(key);
    if (known) return known;
    const made = this.#remember(key, yield* compose());
    this.#paragraphs.set(key, made);
    return made;
  }

  #remember(key: string, paragraph: Paragraph): Remembered {
    const stamp = `¶${this.#count++}`;
    this.#names.set(paragraph, { key, stamp });
    paragraph.keepLines();
    return { paragraph, stamp };
  }

  /** The plan of a section made last time, as far as its blocks are still the same. */
  standing(
    section: string,
    blocks: readonly FlowBlock[],
  ): { planned: PlannedPage[]; same: number } {
    const plan = this.#plans.get(section);
    if (!plan) return { planned: [], same: 0 };
    let same = 0;
    const { looks, lines } = plan;
    // The options of a block may have become fewer, but have to include the one it was set in.
    const options: number[] = [];
    for (; same < blocks.length && looks[same] === lookOf(blocks[same]!); same++) {
      const option = blocks[same]!.options.findIndex((o) => o.lines === lines[same]);
      if (option < 0 && lines[same] !== undefined) break;
      options.push(option);
    }
    if (same === blocks.length && same === looks.length) same = Infinity;
    const planned = plan.planned.map((page) => ({
      ...page,
      placements: page.placements.map((p) => ({ ...p, option: options[p.block] ?? p.option })),
    }));
    return { planned, same };
  }

  keepPlan(section: string, blocks: readonly FlowBlock[], planned: PlannedPage[]): void {
    const lines: (number | undefined)[] = blocks.map(() => undefined);
    this.#plans.set(section, { looks: blocks.map(lookOf), lines, planned });
    for (const { placements } of planned) {
      for (const { block, option } of placements) {
        const { source, paragraph, options } = blocks[block]!;
        lines[block] = options[option]!.lines;
        if (!source || !paragraph) continue;
        const count = options[option]!.lines;
        this.#next.set(nameOf(source), { ...this.#names.get(paragraph)!, paragraph, count });
      }
    }
  }

  page(key: string, make: () => MadePage): MadePage {
    let made = this.#pages.get(key);
    if (!made) this.#pages.set(key, (made = make()));
    return made;
  }

  /** Anything else that depends on nothing but its key. */
  made<T extends object>(key: string, make: () => T): T {
    let made = this.#made.get(key) as T | undefined;
    if (!made) this.#made.set(key, (made = make()));
    return made;
  }
}

const nameOf = ({ block, piece }: Source): string => `${piece} ${block}`;

/** Everything about a block that decides where it and the blocks after it are placed. */
const lookOf = ({ kind, stamp, shift, options, keepWithNext }: FlowBlock): string => {
  const space = kind === 'space' ? options[0]!.lines : '';
  return `${kind} ${stamp ?? ''} ${shift ?? 0} ${space} ${keepWithNext ?? ''}`;
};

/** Where the lines start that an edit has left alone. */
function standing({ paragraph, count }: Kept, text: string): number[] {
  const before = paragraph.text;
  let same = 0;
  while (same < before.length && before[same] === text[same]) same++;
  const starts: number[] = [];
  for (let line = 1; line < count; line++) {
    const start = paragraph.startOf(count, line);
    const word = /^\S*/.exec(before.slice(start))![0].length;
    // A line whose first word has changed may have to give it up, or to take it back.
    if (start + word >= same) break;
    starts.push(start);
  }
  return starts;
}
