import type {
  Book,
  DisplayItem,
  LaidOutBook,
  Page,
  PageKind,
  Section,
  TocEntry,
} from '@turner/core';
import { breakTitle, DisplayComposer } from './compose.ts';
import { drawOrnament, FlowBuilder, solid, type FlowContext } from './flow.ts';
import { Face, loadFaces, type FontLoader } from './fonts.ts';
import {
  colophonPage,
  contentsPages,
  copyrightPage,
  DISPLAY_SINK,
  halfTitle,
  partPage,
  titlePage,
  type ContentsEntry,
  type PageArt,
} from './frontmatter.ts';
import { Hyphenator, patternLanguage } from './hyphenate.ts';
import { swelledRule } from './ornaments.ts';
import { paginate, type FlowBlock, type PlannedPage } from './paginate.ts';
import {
  pageMetrics,
  resolveStyle,
  type BookStyle,
  type FaceName,
  type PageMetrics,
  type RunningHead,
  type StyleOverrides,
} from './style.ts';
import { finish, type Steps } from './steps.ts';
import { TextShaper } from './text.ts';

export interface TypesetterOptions {
  loadFont: FontLoader;
  style?: StyleOverrides;
  /** Languages whose hyphenation patterns to load, as BCP 47 tags. Defaults to English. */
  languages?: string[];
}

interface Draft {
  kind: PageKind;
  sectionId?: string;
  /** The page counts in the numbering but the number is not printed. */
  silent: boolean;
  heads: boolean;
  /** Folio at the foot, as on chapter openings. */
  drop: boolean;
  art?: PageArt;
  chapter?: string;
  part?: string;
}

export class BookTypesetter {
  readonly style: BookStyle;
  readonly metrics: PageMetrics;
  readonly #faces: Map<string, Face>;
  readonly #hyphenators: Map<string, Hyphenator>;
  readonly #shaper: TextShaper;

  private constructor(
    style: BookStyle,
    faces: Map<string, Face>,
    hyphenators: Map<string, Hyphenator>,
  ) {
    this.style = style;
    this.metrics = pageMetrics(style);
    this.#faces = faces;
    this.#hyphenators = hyphenators;
    this.#shaper = new TextShaper(style, faces);
  }

  static async create(options: TypesetterOptions): Promise<BookTypesetter> {
    const style = resolveStyle(options.style);
    const refs = Object.entries(style.family.faces).map(([key, face]) => ({ key, ...face }));
    const languages = options.languages ?? ['en'];
    const [faces, hyphenators] = await Promise.all([
      loadFaces(refs, options.loadFont, languages[0]),
      Promise.all(
        languages.map(async (tag) => {
          const key = patternLanguage(tag) ?? tag;
          return [key, await Hyphenator.load(tag, style.hyphenation)] as const;
        }),
      ),
    ]);
    return new BookTypesetter(style, faces, new Map(hyphenators));
  }

  faces(): ReadonlyMap<string, Face> {
    return this.#faces;
  }

  layout(book: Book): LaidOutBook {
    return finish(this.layoutSteps(book));
  }

  /** The same work in steps of about a paragraph or a page; see `Steps`. */
  *layoutSteps(book: Book): Steps<LaidOutBook> {
    const { meta } = book;
    const language = patternLanguage(meta.language) ?? meta.language;
    const hyphenator = this.#hyphenators.get(language);
    if (!hyphenator) {
      throw new Error(
        `No hyphenation loaded for "${meta.language}"; pass it in createTypesetter({ languages })`,
      );
    }
    const composer = new DisplayComposer(this.#shaper, this.metrics, hyphenator);
    const context: FlowContext = {
      shaper: this.#shaper,
      hyphenator,
      measure: this.metrics.measure,
    };

    const isDisplay = (s: Section): boolean => s.kind === 'dedication' || s.kind === 'epigraph';
    const firstBody = Math.max(
      0,
      book.sections.findIndex((s) => s.kind === 'part' || s.kind === 'chapter'),
    );
    const front = book.sections.slice(0, firstBody);
    const body = book.sections.slice(firstBody);

    const bodyDrafts = yield* this.#body(body, composer, context, 0);
    const listed = book.sections.filter((s) => !isDisplay(s));
    const wantsContents = listed.filter((s) => s.kind !== 'part').length > 1;

    // Contents come before a preface, whose numbers they quote; their length depends only on the
    // number of entries, so a trial setting fixes it.
    const display = front.filter(isDisplay);
    const prefatory = front.filter((s) => !isDisplay(s));
    const build = function* (this: BookTypesetter, entries: ContentsEntry[]): Steps<Draft[]> {
      const drafts: Draft[] = [
        plain('half-title', halfTitle(composer, meta)),
        blank(),
        plain('title', titlePage(composer, meta)),
        plain('copyright', copyrightPage(composer, meta)),
      ];
      for (const section of display) {
        toRecto(drafts);
        drafts.push(...(yield* this.#displaySection(section, context)));
      }
      if (wantsContents) {
        toRecto(drafts);
        for (const art of contentsPages(composer, entries)) drafts.push(plain('contents', art));
      }
      if (prefatory.length > 0) {
        toRecto(drafts);
        drafts.push(...(yield* this.#body(prefatory, composer, context, drafts.length)));
      }
      toRecto(drafts);
      return drafts;
    }.bind(this);
    const describe = (folios: Map<string, string>): ContentsEntry[] =>
      listed.map((s) => ({
        kind: s.kind,
        label: s.label,
        title: s.title,
        folio: folios.get(s.id) ?? '0',
      }));

    const folios = new Map<string, string>();
    const number = (drafts: Draft[], format: (n: number) => string): void =>
      drafts.forEach((d, i) => {
        if (d.sectionId && !folios.has(d.sectionId)) folios.set(d.sectionId, format(i + 1));
      });
    number(bodyDrafts, String);
    number(yield* build(describe(folios)), roman);
    const frontDrafts = yield* build(describe(folios));

    const end: Draft[] = [];
    if (this.style.colophon) {
      if (bodyDrafts.length % 2 === 1) end.push(blank());
      end.push(plain('colophon', colophonPage(composer)));
    }
    const drafts = [...frontDrafts, ...bodyDrafts, ...end];
    if (drafts.length % 2 === 1) drafts.push(blank());

    const pages: Page[] = [];
    for (const [index, draft] of drafts.entries()) {
      yield;
      const inFront = index < frontDrafts.length;
      const n = inFront ? roman(index + 1) : String(index - frontDrafts.length + 1);
      const folio = draft.silent ? null : n;
      const items = this.#page(draft, index, folio, book, composer);
      const page: Page = { index, kind: draft.kind, folio, items };
      if (draft.sectionId) page.sectionId = draft.sectionId;
      pages.push(page);
    }

    return {
      meta,
      trim: { ...this.style.trim },
      fonts: this.#usedFonts(pages),
      pages,
      toc: contentsTree(listed, pages),
    };
  }

  #usedFonts(pages: Page[]): LaidOutBook['fonts'] {
    const used = new Set<string>();
    for (const { items } of pages) for (const i of items) if (i.type === 'glyphs') used.add(i.font);
    return [...this.#faces].filter(([key]) => used.has(key)).map(([, face]) => face.ref);
  }

  *#body(
    sections: Section[],
    composer: DisplayComposer,
    context: FlowContext,
    offset: number,
  ): Steps<Draft[]> {
    const drafts: Draft[] = [];
    let part: string | undefined;
    let facing: number | undefined;
    const recto = (): boolean => (offset + drafts.length) % 2 === 0;

    for (const section of sections) {
      const name = section.title ?? section.label;
      if (section.kind === 'part') {
        if (!recto()) drafts.push(blank());
        drafts.push({
          ...plain('part', partPage(composer, section.label, section.title)),
          sectionId: section.id,
        });
        drafts.push(blank());
        part = name;
        facing = undefined;
        if (section.blocks.length === 0) continue;
      } else if (this.style.chapterStart === 'recto' && !recto()) {
        drafts.push(blank());
        facing = undefined;
      }

      const { blocks, opening } = yield* this.#sectionFlow(section, composer, context);
      if (blocks.length === 0) continue;
      const planned = yield* paginate(blocks, {
        lines: this.metrics.lines,
        startsOn: recto() ? 'recto' : 'verso',
        ...(recto() && facing !== undefined ? { firstDepth: facing } : {}),
      });
      planned.forEach((page, i) => {
        const first = i === 0 && opening;
        const draft: Draft = {
          kind: first ? 'chapter-opening' : 'body',
          sectionId: section.id,
          silent: false,
          heads: !first,
          drop: first,
          art: (x) => this.#text(blocks, page, x),
        };
        if (name) draft.chapter = name;
        if (part) draft.part = part;
        drafts.push(draft);
      });
      const lastPage = planned[planned.length - 1]!;
      // A chapter that fills its last left-hand page sets the depth of the page facing it.
      facing = lastPage.used === lastPage.depth ? lastPage.depth : undefined;
    }
    return drafts;
  }

  *#sectionFlow(
    section: Section,
    composer: DisplayComposer,
    context: FlowContext,
  ): Steps<{ blocks: FlowBlock[]; opening: boolean }> {
    const flow = new FlowBuilder(context);
    const opening = section.kind !== 'part';
    if (opening) flow.blocks.push(this.#chapterHead(section, composer));
    yield* flow.section(section.blocks, opening);
    return { blocks: flow.finish(), opening };
  }

  /** The sink of a chapter opening: numeral, ornament and title, centred. */
  #chapterHead(section: Section, c: DisplayComposer): FlowBlock {
    const { measure, leading } = this.metrics;
    const { label, title } = section;
    const type = c.shaper.body({ size: 17 });
    const lines = title
      ? (breakTitle(title, measure * 0.88, (t) => c.width(t, type)) ?? [title])
      : [];
    const sink =
      this.style.chapterSink + (label && title ? 1 : 0) + Math.max(0, lines.length - 1) * 1.5;
    const head = solid(Math.ceil(sink), (x, y0) => {
      const mid = x + measure / 2;
      const y = (n: number): number => y0 + n * leading;
      const items: DisplayItem[] = [];
      let at = 3.6;
      if (label) {
        // Numerals are capitals by nature; a word such as "Chapter" is quieter in small ones.
        const numeral = /^[IVXLCDM]+\.?$/.test(label);
        const style = numeral
          ? c.shaper.capitals(19, 0.12)
          : c.shaper.smallCaps(title ? 13 : 16, 0.16);
        items.push(...c.line(label.replace(/\.$/, ''), style, mid, y(at), 'center'));
        at += title ? 1.9 : 0;
      }
      lines.forEach((line, i) => {
        items.push(...c.line(line, type, mid, y(at + i * 1.5), 'center'));
      });
      at += Math.max(0, lines.length - 1) * 1.5;
      items.push(drawOrnament(swelledRule, mid, y(at + 1.45), 74));
      return items;
    });
    head.keepWithNext = true;
    return head;
  }

  /** Dedications and epigraphs: set as centred or quiet text, high on their own page. */
  *#displaySection(section: Section, context: FlowContext): Steps<Draft[]> {
    const flow = new FlowBuilder(context);
    flow.blocks.push(solid(DISPLAY_SINK, () => []));
    if (section.kind === 'dedication') {
      const inscription = {
        type: 'quote' as const,
        variant: 'inscription' as const,
        blocks: section.blocks,
      };
      yield* flow.section([inscription], false);
    } else yield* flow.section([{ type: 'quote', blocks: section.blocks }], false);
    const blocks = flow.finish();
    const { lines } = this.metrics;
    const planned = yield* paginate(blocks, { lines, startsOn: 'recto', minLastPage: 0 });
    return planned.map((page) => ({
      ...plain('dedication', (x) => this.#text(blocks, page, x)),
      sectionId: section.id,
    }));
  }

  #text(blocks: FlowBlock[], page: PlannedPage, x: number): DisplayItem[] {
    const { firstBaseline, leading } = this.metrics;
    const items: DisplayItem[] = [];
    for (const { block, option, from, to, at } of page.placements) {
      const { draw } = blocks[block]!;
      for (let line = from; line < to; line++) {
        const y = firstBaseline + (at + line - from) * leading;
        items.push(...(draw?.(option, line, x, y) ?? []));
      }
    }
    return items;
  }

  #page(
    draft: Draft,
    index: number,
    folio: string | null,
    book: Book,
    c: DisplayComposer,
  ): DisplayItem[] {
    const { margins, trim, fontSize } = this.style;
    const recto = index % 2 === 0;
    const left = recto ? margins.inner : margins.outer;
    const { measure, lines, leading } = this.metrics;
    const items = draft.art?.(left) ?? [];
    if (folio && draft.drop) {
      // Halfway between the last line of a full page and the trimmed edge, or nearly.
      const y = Math.min(c.row(lines - 1) + 2.5 * leading, trim.height - 24);
      items.push(...c.line(folio, c.shaper.body(), left + measure / 2, y, 'center'));
    }
    if (folio && draft.heads) {
      const y = margins.top - 1.75 * fontSize;
      const { verso, recto: right } = this.style.runningHeads;
      const text = headText(recto ? right : verso, book, draft);
      if (text) {
        const style = c.shaper.smallCaps(fontSize * 0.87, 0.13);
        const fitted = shorten(text, measure - 64, (t) => c.width(t, style));
        items.push(...c.line(fitted, style, left + measure / 2, y, 'center'));
      }
      const [x, align] = recto ? [left + measure, 'right' as const] : [left, 'left' as const];
      items.push(...c.line(folio, c.shaper.body({ size: fontSize * 0.96 }), x, y, align));
    }
    return items;
  }
}

const blank = (): Draft => ({ kind: 'blank', silent: true, heads: false, drop: false });
const plain = (kind: PageKind, art: PageArt): Draft => ({
  kind,
  art,
  silent: true,
  heads: false,
  drop: false,
});

function toRecto(drafts: Draft[]): void {
  if (drafts.length % 2 === 1) drafts.push(blank());
}

function headText(head: RunningHead, book: Book, draft: Draft): string | null {
  if (head === null) return null;
  if (typeof head === 'object') return head.text;
  if (head === 'author') return book.meta.author;
  if (head === 'part') return draft.part ?? book.meta.title;
  if (head === 'chapter') return draft.chapter ?? book.meta.title;
  return book.meta.title;
}

/** Drops a subtitle, then whole words, until the text fits. */
function shorten(text: string, room: number, width: (text: string) => number): string {
  if (width(text) <= room) return text;
  const main = text.split(/[:;]|, or,? /)[0]!;
  if (width(main) <= room) return main;
  const words = main.split(' ');
  while (words.length > 1 && width(`${words.join(' ')}…`) > room) words.pop();
  return `${words.join(' ')}…`;
}

function contentsTree(listed: Section[], pages: Page[]): TocEntry[] {
  const firstPage = new Map<string, Page>();
  for (const p of pages) {
    if (p.sectionId && !firstPage.has(p.sectionId)) firstPage.set(p.sectionId, p);
  }
  let inPart = false;
  return listed.flatMap((s) => {
    if (s.kind === 'part') inPart = true;
    const page = firstPage.get(s.id);
    if (!page) return [];
    return {
      sectionId: s.id,
      label: [s.label, s.title].filter(Boolean).join(' · ') || s.id,
      depth: s.kind === 'chapter' && inPart ? 1 : 0,
      pageIndex: page.index,
      folio: page.folio,
    };
  });
}

/** Lower-case roman numerals, for front matter. */
export function roman(value: number): string {
  const table = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ] as const;
  let out = '';
  for (const [n, s] of table) for (; value >= n; value -= n) out += s;
  return out;
}

export type { FaceName };
