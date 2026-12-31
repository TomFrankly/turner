import type {
  Book,
  BookMeta,
  DisplayItem,
  LaidOutBook,
  Page,
  PageKind,
  PageStarts,
  Section,
  TocEntry,
} from '@turner/core';
import { DisplayComposer } from './compose.ts';
import { drawOrnament, FlowBuilder, solid, type FlowContext } from './flow.ts';
import { Face, loadFaces, type FontLoader } from './fonts.ts';
import { textLength, usesCode } from './images.ts';
import { roman } from './numerals.ts';
import { penLine } from './pen.ts';
import { rulingOf, type TypesetBook } from './paper.ts';
import { graphemes, type MeasureText } from './fallback.ts';
import {
  colophonPage,
  contentsPages,
  copyrightPage,
  DISPLAY_SINK,
  halfTitle,
  partPage,
  centredCarets,
  titleCarets,
  titlePage,
  type ContentsEntry,
  type PageArt,
} from './frontmatter.ts';
import { Hyphenator, patternLanguage } from './hyphenate.ts';
import { swelledRule } from './ornaments.ts';
import { LayoutMemory, type MadePage } from './memory.ts';
import type { PageCarets } from './carets.ts';
import type { LayoutChange, LiveLayout, UpdateOptions } from './live.ts';
import {
  fillPages,
  paginate,
  type FlowBlock,
  type PaginateOptions,
  type PlannedPage,
} from './paginate.ts';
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
  /**
   * The book about to be set. Its language stands in for `languages`, and the monospaced face is not
   * loaded unless it has code.
   */
  book?: Book;
  /** Measures characters that need a system font; asks the canvas unless given. */
  measureText?: MeasureText;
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
  /** Where in its section the page starts. */
  offset?: number;
  carets?: (x: number) => PageCarets;
  /** The same for pages with the same text at the same places. */
  stamp?: string;
}

/**
 * Longest text, in characters, that is bound as a booklet: about 24 pages as designed. Pages would
 * not do, because a choice of larger type should not add a half-title.
 */
const SLIM_LENGTH = 40_000;

/** How much text the opening of a book has at least, in characters: some eight pages. */
const OPENING_LENGTH = 12_000;
/** It takes time of its own to set, which is not to be a larger share of the whole than this. */
const OPENING_SHARE = 0.3;

/** The title of the book over a section without a name of its own. */
interface BookTitle {
  shown: string;
  /** As readers can change it, for a layout to be edited. */
  written: string | undefined;
}

const writtenTitle = ({ writing }: Book): string | undefined =>
  writing?.title?.map(({ text }) => text).join('');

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
    measureText?: MeasureText,
  ) {
    this.style = style;
    this.metrics = pageMetrics(style);
    this.#faces = faces;
    this.#hyphenators = hyphenators;
    this.#shaper = new TextShaper(style, faces, measureText);
  }

  static async create(options: TypesetterOptions): Promise<BookTypesetter> {
    const style = resolveStyle(options.style);
    const { book } = options;
    const refs = Object.entries(style.family.faces)
      .filter(([key]) => key !== 'mono' || !book || usesCode(book))
      .map(([key, face]) => ({ key, ...face }));
    const languages = options.languages ?? [book?.meta.language ?? 'en'];
    const [faces, hyphenators] = await Promise.all([
      loadFaces(refs, options.loadFont, languages[0]),
      Promise.all(
        languages.map(async (tag) => {
          const key = patternLanguage(tag) ?? tag;
          return [key, await Hyphenator.load(tag, style.hyphenation)] as const;
        }),
      ),
    ]);
    return new BookTypesetter(style, faces, new Map(hyphenators), options.measureText);
  }

  faces(): ReadonlyMap<string, Face> {
    return this.#faces;
  }

  layout(book: Book): LaidOutBook {
    return finish(this.layoutSteps(book));
  }

  /** The same work in steps of about a paragraph or a page; see `Steps`. */
  *layoutSteps(book: Book): Steps<LaidOutBook> {
    return (yield* this.#layOut(book)).layout;
  }

  /**
   * The first pages of a long book, to be read while the rest is being set: all that comes before the text, and the
   * first chapters of it. They are as they will be in the whole, but for the page numbers that a table of contents
   * does not give yet. Null if there is little to be gained.
   */
  *openingSteps(book: Book): Steps<LaidOutBook | null> {
    const whole = textLength(book);
    const first = firstOfBody(book);
    let length = 0;
    let end = 0;
    while (end < book.sections.length && (end <= first || length < OPENING_LENGTH))
      length += textLength({ ...book, sections: [book.sections[end++]!] });
    if (end === book.sections.length || length > OPENING_SHARE * whole) return null;
    return (yield* this.#layOut(book, undefined, end)).layout;
  }

  /** Sets a book that is to be edited. */
  edit(book: Book): LiveLayout {
    return finish(this.editSteps(book));
  }

  /** The same in steps. */
  *editSteps(book: Book): Steps<LiveLayout> {
    const memory = new LayoutMemory(this.style.flow === 'steady');
    let current = yield* this.#layOut(book, memory);
    memory.opened = true;
    return {
      get layout() {
        return current.layout;
      },
      get carets() {
        return current.carets;
      },
      update: (changed: Book, { writing }: UpdateOptions = {}): LayoutChange => {
        memory.writing = writing;
        const before = current.layout.pages;
        current = finish(this.#layOut(changed, memory));
        const changedPages = current.layout.pages.flatMap((page, i) =>
          page === before[i] ? [] : [i],
        );
        return { ...current, changedPages };
      },
    };
  }

  *#layOut(
    book: Book,
    memory?: LayoutMemory,
    /** The sections from here on are left out. */
    end = Infinity,
  ): Steps<{ layout: LaidOutBook; carets: PageCarets[] }> {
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
      hyphenator: this.style.hyphenation.enabled ? hyphenator : null,
      measure: this.metrics.measure,
      lines: this.metrics.lines,
      memory,
    };
    const made = <T extends object>(key: string, make: () => T): T =>
      memory ? memory.made(key, make) : make();
    const stamped = (kind: PageKind, matter: unknown, make: () => PageArt): Draft => {
      const stamp = memory ? `${kind} ${JSON.stringify(matter)}` : '';
      return { ...plain(kind, made(stamp, make)), ...(memory ? { stamp } : {}) };
    };

    const isDisplay = (s: Section): boolean => s.kind === 'dedication' || s.kind === 'epigraph';
    const firstBody = firstOfBody(book);
    const isWhole = end >= book.sections.length;
    const front = book.sections.slice(0, firstBody);
    const body = book.sections.slice(firstBody, end);

    const bodyDrafts = yield* this.#body(body, composer, context, 0, {
      shown: meta.title.trim(),
      written: memory && writtenTitle(book),
    });
    const listed = book.sections.filter((s) => !isDisplay(s));
    const slim =
      memory?.slim ??
      (this.style.frontMatter === 'auto'
        ? textLength(book) <= SLIM_LENGTH
        : this.style.frontMatter === 'slim');
    if (memory) memory.slim = slim;
    const headed = listed.filter((s) => s.label || s.title);
    const entered = headed.filter((s) => s.kind !== 'part').length;
    const wantsContents =
      this.style.contents === 'auto' ? entered > (slim ? 2 : 1) : this.style.contents;

    // Contents come before a preface, whose numbers they quote; their length depends only on the
    // number of entries, so a trial setting fixes it.
    const display = front.filter(isDisplay);
    const prefatory = front.filter((s) => !isDisplay(s));
    const build = function* (this: BookTypesetter, entries: ContentsEntry[]): Steps<Draft[]> {
      const title = [
        this.#titleDraft(book, composer, stamped, memory),
        stamped('copyright', meta, () => copyrightPage(composer, meta)),
      ];
      const drafts: Draft[] = slim
        ? title
        : [stamped('half-title', meta, () => halfTitle(composer, meta)), blank(), ...title];
      for (const section of display) {
        toRecto(drafts);
        drafts.push(...(yield* this.#displaySection(section, context)));
      }
      if (wantsContents) {
        toRecto(drafts);
        const arts = made(`contents ${JSON.stringify(entries)}`, () =>
          contentsPages(composer, entries),
        );
        for (const [i, art] of arts.entries()) {
          drafts.push(stamped('contents', [i, entries], () => art));
        }
      }
      if (prefatory.length > 0) {
        toRecto(drafts);
        drafts.push(...(yield* this.#body(prefatory, composer, context, drafts.length)));
      }
      toRecto(drafts);
      return drafts;
    }.bind(this);
    const describe = (folios: Map<string, string>): ContentsEntry[] =>
      headed.map((s) => ({
        kind: s.kind,
        label: s.label,
        title: s.title,
        folio: folios.get(s.id) ?? (isWhole ? '0' : ''),
      }));

    const folios = new Map<string, string>();
    const number = (drafts: Draft[], format: (n: number) => string): void =>
      drafts.forEach((d, i) => {
        if (d.sectionId && !folios.has(d.sectionId)) folios.set(d.sectionId, format(i + 1));
      });
    number(bodyDrafts, String);
    number(yield* build(describe(folios)), roman);
    const frontDrafts = yield* build(describe(folios));

    const back: Draft[] = [];
    const colophon = this.style.colophon === 'auto' ? !slim : this.style.colophon;
    if (colophon) {
      if (bodyDrafts.length % 2 === 1) back.push(blank());
      back.push(stamped('colophon', null, () => colophonPage(composer)));
    }
    const drafts = [...frontDrafts, ...bodyDrafts, ...(isWhole ? back : [])];
    while (isWhole && (drafts.length % 2 === 1 || drafts.length < 2 * this.style.minLeaves)) {
      drafts.push(blank());
    }

    const pages: Page[] = [];
    const carets: PageCarets[] = [];
    for (const [index, draft] of drafts.entries()) {
      yield;
      const inFront = index < frontDrafts.length;
      const n = inFront ? roman(index + 1) : String(index - frontDrafts.length + 1);
      const folio = draft.silent ? null : n;
      const make = (): MadePage => {
        const items = this.#page(draft, index, folio, book, composer);
        const page: Page = { index, kind: draft.kind, folio, items };
        if (draft.sectionId) page.sectionId = draft.sectionId;
        const { inner, outer } = this.style.margins;
        const left = index % 2 === 0 ? inner : outer;
        return { page, carets: draft.carets?.(left) ?? { left, lines: [], boxes: [] } };
      };
      const { kind, sectionId, heads, drop, chapter, part, stamp } = draft;
      const { title, author } = meta;
      const look = [
        index,
        folio,
        kind,
        sectionId,
        heads,
        drop,
        chapter,
        part,
        title,
        author,
        stamp,
      ];
      const set = memory ? memory.page(JSON.stringify(look), make) : make();
      pages.push(set.page);
      if (memory) carets.push(set.carets);
    }

    const laidOut: TypesetBook = {
      meta,
      trim: { ...this.style.trim },
      fonts: this.#usedFonts(pages),
      pages,
      toc: contentsTree(listed, pages, meta),
      starts: pageStarts(drafts),
    };
    const missing = missingCharacters(pages);
    if (missing.length > 0) laidOut.missing = missing;
    const ruling = rulingOf(this.style, this.metrics);
    if (ruling) laidOut.ruling = ruling;
    if (Object.keys(this.style.ink).length > 0) laidOut.ink = this.style.ink;
    memory?.turn();
    return { layout: laidOut, carets };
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
    /** Stands over the first section if that has no name of its own. */
    title?: BookTitle,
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
          stamp: JSON.stringify([section.label, section.title]),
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

      const { blocks, opening } = yield* this.#sectionFlow(
        section,
        composer,
        context,
        section === sections[0] ? title : undefined,
      );
      if (blocks.length === 0) continue;
      const planned = yield* this.#plan(section, blocks, context, {
        lines: this.metrics.lines,
        startsOn: recto() ? 'recto' : 'verso',
        ...(recto() && facing !== undefined ? { firstDepth: facing } : {}),
        minLastPage: Math.min(6, Math.round(this.metrics.lines / 5)),
      });
      planned.forEach((page, i) => {
        const first = i === 0 && opening;
        const draft: Draft = {
          kind: first ? 'chapter-opening' : 'body',
          sectionId: section.id,
          silent: false,
          heads: !first,
          drop: first,
          offset: i === 0 ? 0 : startOffset(blocks, page),
          art: (x) => this.#text(blocks, page, x),
          ...(context.memory
            ? {
                carets: (x: number) => this.#caretsOn(blocks, page, x),
                stamp: stampOf(blocks, page),
              }
            : {}),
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

  /** Divides a section into pages, near what they were if somebody is writing in it. */
  *#plan(
    section: Section,
    blocks: FlowBlock[],
    { memory }: FlowContext,
    options: PaginateOptions,
  ): Steps<PlannedPage[]> {
    let planned: PlannedPage[];
    if (this.style.flow === 'steady') planned = fillPages(blocks, options.lines);
    else if (memory?.writing === undefined) planned = yield* paginate(blocks, options);
    else planned = fillPages(blocks, options.lines, memory.standing(section.id, blocks));
    memory?.keepPlan(section.id, blocks, planned);
    return planned;
  }

  *#sectionFlow(
    section: Section,
    composer: DisplayComposer,
    context: FlowContext,
    bookTitle?: BookTitle,
  ): Steps<{ blocks: FlowBlock[]; opening: boolean }> {
    const flow = new FlowBuilder(context);
    const opening = section.kind !== 'part';
    if (opening) {
      const { label } = section;
      const inherited = label || section.title !== undefined ? undefined : bookTitle;
      const title = section.title ?? inherited?.shown;
      flow.blocks.push(this.#chapterHead({ label, title, written: inherited?.written }, composer));
    }
    const { memory } = context;
    const initial = opening && (!memory?.opened || memory.initials.has(section.id));
    yield* flow.section(section.blocks, initial);
    if (memory && !memory.opened && flow.hasInitial) memory.initials.add(section.id);
    return { blocks: flow.finish(), opening };
  }

  /** The title page, with places for a caret if readers can change the title. */
  #titleDraft(
    book: Book,
    composer: DisplayComposer,
    stamped: (kind: PageKind, matter: unknown, make: () => PageArt) => Draft,
    memory: LayoutMemory | undefined,
  ): Draft {
    const { meta } = book;
    const draft = stamped('title', meta, () => titlePage(composer, meta));
    const title = memory && writtenTitle(book);
    if (title === undefined) return draft;
    const carets = (left: number): PageCarets => ({
      left,
      lines: titleCarets(composer, title, left),
      boxes: [],
    });
    return { ...draft, carets, stamp: `${draft.stamp} ${JSON.stringify(title)}` };
  }

  /**
   * The sink of a chapter opening: numeral, ornament and title, centred. `written` is the title of the book as readers can
   * change it, if that is what stands here.
   */
  #chapterHead(
    {
      label,
      title,
      written,
    }: { label: string | undefined; title: string | undefined; written: string | undefined },
    c: DisplayComposer,
  ): FlowBlock {
    const { measure, leading } = this.metrics;
    const { chapterSink, fontSize, paper } = this.style;
    const type = c.shaper.body({ size: Math.max(17, fontSize * 1.16) });
    const lines = title ? c.titleLines(title, type, measure * 0.88) : [];
    // The head keeps its own spacing where the grid of the text is wider than it needs.
    const onLines = paper !== 'plain';
    const unit = onLines ? 1 : (14.7 * type.size) / 17 / leading;
    const top = Math.max(onLines ? 1 : 0.7, chapterSink - (onLines ? 5 : 5.4));
    const step = onLines ? Math.ceil(type.size / leading - 0.2) : 1.5;
    const next = onLines ? 2 : 1.9;
    const after = Math.max(0, lines.length - 1) * step;
    const depth = top + ((label && title ? next : 0) + after + 1.45) * unit + 0.9;
    const sink = Math.max(depth, chapterSink + ((label && title ? 1 : 0) + after) * unit);
    const head = solid(Math.ceil(sink - 1e-6), (x, y0) => {
      const mid = x + measure / 2;
      const y = (n: number): number => y0 + n * leading;
      const items: DisplayItem[] = [];
      let at = top;
      if (label) {
        // Numerals are capitals by nature; a word such as "Chapter" is quieter in small ones.
        const numeral = /^[IVXLCDM]+\.?$/.test(label);
        const style = numeral
          ? c.shaper.capitals(19, 0.12)
          : c.shaper.smallCaps(title ? 13 : 16, 0.16);
        items.push(...c.line(label.replace(/\.$/, ''), style, mid, y(at), 'center'));
        at += title ? next * unit : 0;
      }
      lines.forEach((line, i) => {
        items.push(...c.line(line, type, mid, y(at + i * step * unit), 'center'));
      });
      at += after * unit;
      items.push(
        c.shaper.hand
          ? penLine(mid - 37, y(at + 0.7 * unit), 74, 0.9)
          : drawOrnament(swelledRule, mid, y(at + 1.45 * unit), 74),
      );
      return items;
    });
    head.keepWithNext = true;
    head.stamp = JSON.stringify([label, title, written]);
    if (written !== undefined) {
      const baselineOf = (y0: number) => (i: number) => y0 + (top + i * step * unit) * leading;
      head.carets = (_, line, x, y0) => ({
        lines:
          line === 0
            ? centredCarets(c, { title: written, lines, type, baseline: baselineOf(y0) }, x)
            : [],
        boxes: [],
      });
    }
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
      ...(context.memory
        ? { carets: (x: number) => this.#caretsOn(blocks, page, x), stamp: stampOf(blocks, page) }
        : {}),
    }));
  }

  #text(blocks: FlowBlock[], page: PlannedPage, x: number): DisplayItem[] {
    const { firstBaseline, leading } = this.metrics;
    const items: DisplayItem[] = [];
    for (const { block, option, from, to, at } of page.placements) {
      const { draw, shift = 0 } = blocks[block]!;
      for (let line = from; line < to; line++) {
        const y = firstBaseline + (at + line - from) * leading + (at > 0 ? shift : 0);
        items.push(...(draw?.(option, line, x, y) ?? []));
      }
    }
    return items;
  }

  #caretsOn(blocks: FlowBlock[], page: PlannedPage, left: number): PageCarets {
    const { firstBaseline, leading } = this.metrics;
    const carets: PageCarets = { left, lines: [], boxes: [] };
    for (const { block, option, from, to, at } of page.placements) {
      const { carets: find, shift = 0 } = blocks[block]!;
      if (!find) continue;
      const begun = carets.lines.length;
      for (let line = from; line < to; line++) {
        const y = firstBaseline + (at + line - from) * leading + (at > 0 ? shift : 0);
        const { lines, boxes } = find(option, line, left, y);
        carets.lines.push(...lines);
        carets.boxes.push(...boxes);
      }
      // Each cell is read to its end before the next.
      const row = carets.lines.slice(begun);
      if (row[0]?.cell)
        carets.lines.splice(begun, row.length, ...row.sort((a, b) => a.cell!.left - b.cell!.left));
    }
    return carets;
  }

  #page(
    draft: Draft,
    index: number,
    folio: string | null,
    book: Book,
    c: DisplayComposer,
  ): DisplayItem[] {
    const { margins, trim } = this.style;
    const headSize = this.style.headSize ?? this.style.fontSize;
    const recto = index % 2 === 0;
    const left = recto ? margins.inner : margins.outer;
    const { measure, lines, leading } = this.metrics;
    const items = draft.art?.(left) ?? [];
    if (folio && draft.drop) {
      // Halfway between the last line of a full page and the trimmed edge, or nearly.
      const y = Math.min(c.row(lines - 1) + 2.5 * leading, trim.height - 24);
      items.push(
        ...c.line(folio, c.shaper.body({ size: headSize }), left + measure / 2, y, 'center'),
      );
    }
    if (folio && draft.heads) {
      const y = margins.top - 1.75 * headSize;
      const { verso, recto: right } = this.style.runningHeads;
      const text = headText(recto ? right : verso, book, draft);
      if (text) {
        const style = c.shaper.smallCaps(headSize * 0.87, 0.13);
        const fitted = shorten(text, measure - 64, (t) => c.width(t, style));
        items.push(...c.line(fitted, style, left + measure / 2, y, 'center'));
      }
      const [x, align] = recto ? [left + measure, 'right' as const] : [left, 'left' as const];
      items.push(...c.line(folio, c.shaper.body({ size: headSize * 0.96 }), x, y, align));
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
  if (head === 'author') return book.meta.author || book.meta.title;
  if (head === 'part') return draft.part ?? book.meta.title;
  if (head === 'chapter') return draft.chapter ?? book.meta.title;
  return book.meta.title;
}

const stampOf = (blocks: FlowBlock[], { placements }: PlannedPage): string =>
  placements
    .map(({ block, option, from, to, at }) => {
      const { stamp, shift, options, source } = blocks[block]!;
      // Texts that are alike look the same, but a caret has to know them apart.
      const origin = source ? `${source.piece} ${source.block}` : '';
      return `${origin} ${stamp} ${shift} ${options[option]!.lines} ${from}-${to}@${at}`;
    })
    .join('|');

/** The first characters of the source to be found on a page. */
function startOffset(blocks: FlowBlock[], page: PlannedPage): number | undefined {
  for (const { block, option, from } of page.placements) {
    const offset = blocks[block]!.offsetAt?.(option, from);
    if (offset !== undefined) return offset;
  }
  return undefined;
}

/** Blank pages count as the start of what follows them; those at the end stand by themselves. */
function pageStarts(drafts: Draft[]): PageStarts {
  const starts: PageStarts = { sections: [], section: [], offset: [] };
  const known = new Map<string, number>();
  let next = blank();
  for (let i = drafts.length - 1; i >= 0; i--) {
    if (drafts[i]!.kind !== 'blank') next = drafts[i]!;
    const section = next.sectionId ?? `@${next.kind}`;
    let index = known.get(section);
    if (index === undefined) {
      index = starts.sections.push(section) - 1;
      known.set(section, index);
    }
    starts.section[i] = index;
    starts.offset[i] = next.offset ?? 0;
  }
  return starts;
}

function missingCharacters(pages: Page[]): string[] {
  const missing = new Set<string>();
  for (const { items } of pages) {
    for (const item of items) {
      if (item.type !== 'system-text') continue;
      for (const c of graphemes(item.text)) if (!/^[\s\u00ad]+$/u.test(c)) missing.add(c);
    }
  }
  return [...missing];
}

const firstOfBody = ({ sections }: Book): number =>
  Math.max(
    0,
    sections.findIndex((s) => s.kind === 'part' || s.kind === 'chapter'),
  );

/** Drops a subtitle, then whole words, until the text fits. */
function shorten(text: string, room: number, width: (text: string) => number): string {
  if (width(text) <= room) return text;
  const main = text.split(/[:;]|, or,? /)[0]!;
  if (width(main) <= room) return main;
  const words = main.split(' ');
  while (words.length > 1 && width(`${words.join(' ')}…`) > room) words.pop();
  return `${words.join(' ')}…`;
}

/** Text without a heading of its own goes by the title of the book. */
const NUMERAL = /^([ivxlcdm]+|\d+)$/i;

function contentsTree(listed: Section[], pages: Page[], { title, division }: BookMeta): TocEntry[] {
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
      label: [s.label, s.title].filter(Boolean).join(' · ') || title,
      ...(division && !s.title && NUMERAL.test(s.label ?? '') ? { division } : {}),
      depth: s.kind === 'chapter' && inPart ? 1 : 0,
      pageIndex: page.index,
      folio: page.folio,
    };
  });
}

export type { FaceName };
