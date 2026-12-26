import type { Block, Inline, InlineStyle, VerseLine } from '@turner/core';
import { collapseInlines, makeInline, plainText, splitLines } from '@turner/prose';
import {
  attribute,
  childrenOf,
  classesOf,
  descendants,
  find,
  isElement,
  isText,
  squash,
  textOf,
  type Element,
  type Node,
} from './dom.ts';
import type { DropListener, Flow, Source } from './flow.ts';
import { looksLikeHeading } from './headings.ts';
import { ledgerFromLines } from './ledger.ts';
import type { Stylesheet } from './stylesheet.ts';
import { attributionOf, isOrnament, ORNAMENT, versesFromLines } from './blocks.ts';

const BLOCK_TAGS = new Set(
  (
    'address article aside blockquote body center dd details dialog div dl dt fieldset figcaption figure footer form ' +
    'h1 h2 h3 h4 h5 h6 header hr html li main nav ol p pre section table tbody td tfoot th thead tr ul'
  ).split(' '),
);
const SKIPPED_TAGS = new Set([
  'script',
  'style',
  'head',
  'title',
  'template',
  'noscript',
  'svg',
  'math',
  'map',
  'audio',
  'video',
]);
const ITALIC_TAGS = new Set(['i', 'em', 'cite', 'dfn', 'var']);
const BOLD_TAGS = new Set(['b', 'strong']);

// Class names in wide use among Gutenberg transcribers.
const PAGE_NUMBER = /^(x?-?page-?(num|no|number|break)?s?|pgnum|pgno|pagebreak|pb|folio)$/i;
const NOTE_BY_TRANSCRIBER = /^(my-?note|trans-?note|tn(ote)?|transcriber\w*|tr-?note|covernote)$/i;
const ILLUSTRATION = /^(fig\w*|illus\w*|image\w*|plate|caption\w*|img\w*)$/i;
const VERSE = /^(poem\w*|poetry\w*|verses?|stanzas?|canto|song|hymn|ballad|lyrics?)(-container)?$/i;
const LETTER = /^(letter\w*|epistle|correspondence|telegram|note-?letter)$/i;
const QUOTE =
  /^(block-?quot\w*|quot(e|ation)s?|extracts?|excerpt|citation|epigraph|inscription|motto|bq)\d*$/i;
const INSCRIPTION = /^(inscription|sign|placard|epitaph|tombstone|bbox|boxed?)$/i;
const DROP_CAP = /drop-?cap|^letra$|^initial$|^capital$|^firstletter$/i;

interface Context {
  styles: InlineStyle[];
  align?: 'left' | 'center' | 'right';
}

const add = (
  styles: InlineStyle[],
  style: InlineStyle,
  present: boolean | undefined,
): InlineStyle[] =>
  present === undefined || present === styles.includes(style)
    ? styles
    : present
      ? [...styles, style]
      : styles.filter((other) => other !== style);

const matches = (element: Element, pattern: RegExp) =>
  classesOf(element).some((name) => pattern.test(name));
const headingLevel = (element: Element): number | undefined => {
  const tag = /^h([1-6])$/.exec(element.tagName);
  if (tag) return Number(tag[1]);
  for (const name of classesOf(element)) {
    const styled = /^h([1-6])$/.exec(name);
    if (styled) return Number(styled[1]);
  }
  return undefined;
};

export function readHtml(root: Node, stylesheet: Stylesheet, onDrop: DropListener): Source {
  return new HtmlReader(stylesheet, onDrop).read(root);
}

class HtmlReader {
  private flows: Flow[] = [];
  private anchors: string[] = [];
  private readonly contentsTitles = new Map<string, string>();

  constructor(
    private readonly stylesheet: Stylesheet,
    private readonly onDrop: DropListener,
  ) {}

  read(root: Node): Source {
    this.container(root, { styles: [] });
    return { flows: this.flows, contentsTitles: this.contentsTitles };
  }

  /** Children of an element that holds blocks, possibly mixed with loose text. */
  private container(node: Node, context: Context): void {
    let loose: Node[] = [];
    const flush = () => {
      if (loose.some((child) => isElement(child) || (isText(child) && child.value.trim() !== ''))) {
        this.paragraph(loose, undefined, context);
      }
      loose = [];
    };
    for (const child of childrenOf(node)) {
      if (isElement(child) && this.isBlock(child)) {
        flush();
        this.block(child, context);
      } else {
        loose.push(child);
      }
    }
    flush();
  }

  private isBlock(element: Element): boolean {
    if (BLOCK_TAGS.has(element.tagName)) return true;
    for (const inner of descendants(element)) if (BLOCK_TAGS.has(inner.tagName)) return true;
    return false;
  }

  private block(element: Element, outer: Context): void {
    if (this.dropped(element)) return;
    this.noteAnchors(element);

    const hints = this.stylesheet.hintsFor(element);
    const context: Context = {
      styles: this.stylesFor(element, outer.styles),
      align: element.tagName === 'center' ? 'center' : (hints.align ?? outer.align),
    };

    const level = headingLevel(element);
    if (level !== undefined) return this.heading(element, level, context);
    if (this.isContents(element)) return this.contents(element);

    switch (element.tagName) {
      case 'hr':
        this.flows.push({ type: 'gap', rule: true });
        return;
      case 'pre':
        return this.preformatted(element, context);
      case 'table':
        return this.table(element, context);
    }

    const hasHeadings = find(element, (inner) => headingLevel(inner) !== undefined) !== undefined;
    if (!hasHeadings) {
      if (matches(element, VERSE)) return this.verse(element, context);
      const isParagraph = element.tagName === 'p';
      if (element.tagName === 'blockquote' || matches(element, QUOTE) || matches(element, LETTER)) {
        return this.quote(element, context, isParagraph);
      }
    }
    if (childrenOf(element).some((child) => isElement(child) && this.isBlock(child))) {
      this.container(element, context);
    } else {
      this.paragraph(childrenOf(element), element, context);
    }
  }

  /** Matter that belongs to the transcription, not the book. */
  private dropped(element: Element): boolean {
    const id = attribute(element, 'id');
    const drop = (reason: Parameters<DropListener>[0]) => {
      const text = squash(textOf(element));
      if (text) this.onDrop(reason, text);
      return true;
    };
    if (SKIPPED_TAGS.has(element.tagName)) return true;
    if (matches(element, /^pg-?boilerplate$/i) || /^pg-(header|footer)$/.test(id))
      return drop('boilerplate');
    if (matches(element, NOTE_BY_TRANSCRIBER)) return drop('transcriber note');
    if (matches(element, PAGE_NUMBER) && textOf(element).trim().length < 24)
      return drop('page number');
    if (/\.(jpe?g|png|gif|svg)$/i.test(attribute(element, 'href'))) return drop('illustration');
    if (element.tagName === 'figure' || element.tagName === 'figcaption')
      return drop('illustration');
    if (
      matches(element, ILLUSTRATION) &&
      textOf(element).length < 600 &&
      !this.inlineLetter(element)
    ) {
      return drop('illustration');
    }
    const hints = this.stylesheet.hintsFor(element);
    if (hints.hidden) return drop('transcriber note');
    if (
      hints.marginal &&
      /^[\s[({]*(p(age|g)?\.?\s*)?[\divxlc]+[\s\])}]*$/i.test(textOf(element))
    ) {
      return drop('page number');
    }
    return false;
  }

  private stylesFor(element: Element, inherited: InlineStyle[]): InlineStyle[] {
    const tag = element.tagName;
    const hints = this.stylesheet.hintsFor(element);
    let styles = inherited;
    styles = add(styles, 'italic', hints.italic ?? (ITALIC_TAGS.has(tag) || undefined));
    styles = add(styles, 'bold', hints.bold ?? (BOLD_TAGS.has(tag) || undefined));
    styles = add(styles, 'smallcaps', hints.smallcaps);
    if (tag === 'sup') styles = add(styles, 'superscript', true);
    return styles;
  }

  private noteAnchors(element: Element): void {
    for (const name of [attribute(element, 'id'), attribute(element, 'name')]) {
      if (name) this.anchors.push(name);
    }
  }

  // ---- Inline content ------------------------------------------------------------------------

  /** Styled runs with their original whitespace. */
  private inlines(nodes: readonly Node[], styles: InlineStyle[], inHeading = false): Inline[] {
    const out: Inline[] = [];
    // A heading in small capitals has several; a paragraph that leads in with capitals has one.
    const isPhrase =
      nodes
        .flatMap((node) => (isElement(node) ? [node, ...descendants(node)] : []))
        .filter(
          (inner) => inner.tagName === 'small' && /^\P{Ll}*\p{Lu}\P{Ll}*$/u.test(textOf(inner)),
        ).length > 1;
    const visit = (node: Node, inherited: InlineStyle[]): void => {
      if (isText(node)) {
        out.push(makeInline(node.value, inherited));
        return;
      }
      if (!isElement(node)) return;
      if (node.tagName === 'br') {
        out.push({ text: '', break: true });
        return;
      }
      if (node.tagName === 'img') {
        const letter = this.inlineLetter(node);
        if (letter) out.push(makeInline(letter, inherited));
        return;
      }
      if (this.dropped(node)) return;
      if (node.tagName === 'a' || attribute(node, 'id')) this.noteAnchors(node);
      if (matches(node, DROP_CAP)) {
        // Capitals after a drop cap ("IT is a truth") are its lead-in, not the author's emphasis.
        for (const child of childrenOf(node)) visit(child, inherited);
        out.push({ text: LEAD_IN });
        return;
      }
      const own = this.stylesFor(node, inherited);
      if (node.tagName === 'small' && !inHeading) {
        const before = out.map((run) => run.text).join('');
        const text = textOf(node);
        if (isFauxSmallCaps(before, text)) {
          if (!isPhrase && /^\s*\p{Lu}\s?$/u.test(before)) out.push({ text: LEAD_IN + text });
          else out.push(makeInline(text.toLowerCase(), add(own, 'smallcaps', true)));
          return;
        }
      }
      for (const child of childrenOf(node)) visit(child, own);
    };
    for (const node of nodes) visit(node, styles);
    return resolveLeadIn(out);
  }

  /** Decorated initials drawn as pictures carry their letter as alternative text. */
  private inlineLetter(element: Element): string | undefined {
    const image =
      element.tagName === 'img' ? element : find(element, (inner) => inner.tagName === 'img');
    const alt = image && attribute(image, 'alt').trim();
    return alt && /^[“"‘']?\p{L}$/u.test(alt) ? alt : undefined;
  }

  // ---- Blocks --------------------------------------------------------------------------------

  private push(block: Block): void {
    this.flows.push({ type: 'block', block });
    this.anchors = [];
  }

  private heading(element: Element, level: number, context: Context): void {
    const contentsLinks = [...descendants(element)].filter(isInternalLink);
    // Headings name what they head; whole-heading emphasis is appearance.
    let inlines = collapseInlines(this.inlines(childrenOf(element), [], true));
    if (inlines.length === 0) {
      const image = find(
        element,
        (inner) => inner.tagName === 'img' && attribute(inner, 'alt') !== '',
      );
      if (image) inlines = [{ text: squash(attribute(image, 'alt')) }];
    }
    if (inlines.length === 0) return;
    if (contentsLinks.length > 0 && !this.anchors.some((name) => this.contentsTitles.has(name))) {
      for (const link of contentsLinks) this.noteContentsTitle(link, squash(textOf(element)));
    }
    const text = plainText(inlines);
    if (isOrnament(text)) return this.push({ type: 'break', ornament: ORNAMENT });
    if (/^h[1-6]$/.test(element.tagName) || looksLikeHeading(text) || context.align === 'center') {
      this.pushHeading(level, inlines);
    } else {
      this.paragraph(childrenOf(element), undefined, context);
    }
  }

  private pushHeading(level: number, inlines: Inline[]): void {
    this.flows.push({ type: 'heading', level, inlines, anchors: this.anchors });
    this.anchors = [];
  }

  private paragraph(nodes: readonly Node[], element: Element | undefined, context: Context): void {
    const raw = this.inlines(nodes, context.styles);
    const inlines = collapseInlines(raw);
    if (inlines.length === 0) {
      if (
        nodes.some(
          (node) =>
            isElement(node) &&
            find({ childNodes: [node] } as unknown as Node, (e) => e.tagName === 'img'),
        )
      )
        return;
      this.flows.push({ type: 'gap', rule: false });
      return;
    }
    const text = plainText(inlines);
    if (isOrnament(text)) return this.push({ type: 'break', ornament: ORNAMENT });

    const emphatic =
      context.align === 'center' || inlines.every((run) => run.styles?.includes('bold'));
    if (looksLikeHeading(text) && (emphatic || text === text.toUpperCase())) {
      // Marked up as a paragraph, so its rank is unknown; 2 is where most books put chapters.
      return this.pushHeading(
        2,
        inlines.map(({ styles: _, ...run }) => run),
      );
    }
    if (context.align === 'right' && text.length < 200)
      return this.push({ type: 'attribution', inlines });
    if (element && matches(element, INSCRIPTION)) {
      return this.push({
        type: 'quote',
        variant: 'inscription',
        blocks: [{ type: 'paragraph', inlines }],
      });
    }
    if (context.align === 'center' && text.length < 400) {
      return this.push({
        type: 'quote',
        variant: 'inscription',
        blocks: [{ type: 'paragraph', inlines }],
      });
    }
    const lines = splitLines(raw);
    const filled = lines.filter((line) => plainText(line).trim() !== '');
    if (
      filled.length >= 3 &&
      filled.every((line) => plainText(collapseInlines(line)).length < 72)
    ) {
      for (const block of versesFromLines(lines.map((line) => this.verseLine(line, 0, false))))
        this.push(block);
      return;
    }
    const parts = paragraphsOf(lines);
    if (parts.length > 1) {
      for (const part of parts) this.push({ type: 'paragraph', inlines: part });
      return;
    }
    const attribution = attributionOf(inlines, this.previousBlock());
    this.push(
      attribution ?? {
        type: 'paragraph',
        inlines,
        ...(this.isFlush(element) && { continuation: true }),
      },
    );
  }

  /** Marked by the transcriber as unindented; structure decides whether that means anything. */
  private isFlush(element: Element | undefined): boolean {
    return (
      element !== undefined &&
      matches(element, /^(no-?indent|nind|flush|non|ni|continue\w*|cont)$/i)
    );
  }

  private previousBlock(): Block | undefined {
    const last = this.flows.at(-1);
    return last?.type === 'block' ? last.block : undefined;
  }

  private quote(element: Element, context: Context, isParagraph: boolean): void {
    const saved = this.flows;
    this.flows = [];
    if (isParagraph)
      this.paragraph(childrenOf(element), undefined, { ...context, align: undefined });
    else this.container(element, { ...context, align: undefined });
    const inner = this.flows;
    this.flows = saved;

    const blocks = inner.flatMap((flow) => (flow.type === 'block' ? [flow.block] : []));
    for (const flow of inner) if (flow.type === 'contents') this.flows.push(flow);
    if (blocks.length === 0) return;
    // A quotation of nothing but verse is just verse.
    if (
      blocks.every(
        (block) => block.type === 'verse' || block.type === 'attribution' || block.type === 'break',
      )
    ) {
      blocks.forEach((block) => this.push(block));
      return;
    }
    const variant = matches(element, LETTER)
      ? 'letter'
      : matches(element, INSCRIPTION)
        ? 'inscription'
        : isLetter(blocks)
          ? 'letter'
          : 'extract';
    const previous = this.previousBlock();
    if (isParagraph && previous?.type === 'quote' && previous.variant === variant)
      previous.blocks.push(...blocks);
    else this.push({ type: 'quote', variant, blocks });
  }

  // ---- Verse ---------------------------------------------------------------------------------

  private verseLine(raw: Inline[], extraIndent: number, countSpaces: boolean): VerseLine {
    const lead = (countSpaces ? /^[\s\u00a0]*/ : /^[ \n\t]*[\u00a0\u2002\u2003 ]*/).exec(
      plainText(raw),
    )![0];
    const width = [...lead].reduce(
      (sum, c) =>
        sum +
        (c === '\u2003'
          ? 2
          : c === '\t'
            ? 8
            : c === '\u00a0' || c === '\u2002' || countSpaces
              ? 1
              : 0),
      0,
    );
    return { indent: width / 2 + extraIndent, inlines: collapseInlines(raw) };
  }

  private preformatted(element: Element, context: Context): void {
    const lines: Inline[][] = [[]];
    for (const run of this.inlines(childrenOf(element), context.styles)) {
      const parts = run.text.split('\n');
      parts.forEach((part, i) => {
        if (i > 0) lines.push([]);
        if (part) lines.at(-1)!.push(makeInline(part, run.styles ?? []));
      });
      if (run.break) lines.push([]);
    }
    if (lines.every((line) => plainText(line).trim() === '')) return;
    const ledger = ledgerFromLines(lines.map(plainText));
    if (ledger) return this.push(ledger);
    for (const block of versesFromLines(lines.map((line) => this.verseLine(line, 0, true))))
      this.push(block);
  }

  private verse(element: Element, context: Context): void {
    const lines: VerseLine[] = [];
    const blank = () => {
      if (lines.length > 0 && lines.at(-1)!.inlines.length > 0)
        lines.push({ indent: 0, inlines: [] });
    };
    const visit = (node: Element, styles: InlineStyle[], inheritedIndent: number): void => {
      let loose: Node[] = [];
      const flush = (indent: number) => {
        const raw = splitLines(this.inlines(loose, styles));
        loose = [];
        raw.forEach((line, i) => {
          const verse = this.verseLine(line, indent, false);
          if (verse.inlines.length > 0) lines.push(verse);
          else if (i > 0 && i < raw.length - 1) blank();
        });
      };
      for (const child of childrenOf(node)) {
        const indentClass = isElement(child)
          ? classesOf(child)
              .map((name) => /^(?:i|in|indent)-?(\d+)$/i.exec(name)?.[1])
              .find(Boolean)
          : undefined;
        if (isElement(child) && (this.isBlock(child) || indentClass !== undefined)) {
          flush(inheritedIndent);
          if (this.dropped(child)) continue;
          const isStanza = child.tagName === 'p' || matches(child, /^stanza/i);
          if (isStanza) blank();
          // "i4" and "indent4" are by convention four half-ems.
          visit(
            child,
            this.stylesFor(child, styles),
            indentClass ? Number(indentClass) / 2 : inheritedIndent,
          );
          if (isStanza) blank();
        } else {
          loose.push(child);
        }
      }
      flush(inheritedIndent);
    };
    visit(element, context.styles, 0);
    const credit = creditOf(element);
    const last = lines.findLast((line) => line.inlines.length > 0);
    if (credit && last && squash(plainText(last.inlines)) === credit) {
      lines.splice(lines.indexOf(last));
      for (const block of versesFromLines(lines)) this.push(block);
      this.push({ type: 'attribution', inlines: [{ text: credit }] });
      return;
    }
    for (const block of versesFromLines(lines)) this.push(block);
  }

  // ---- Tables and contents lists -------------------------------------------------------------

  private table(element: Element, context: Context): void {
    const rows = [...descendants(element)].filter((inner) => inner.tagName === 'tr');
    const cellsOf = (row: Element) =>
      childrenOf(row).filter(
        (cell): cell is Element => isElement(cell) && /^t[dh]$/.test(cell.tagName),
      );
    const isLayout = rows.every(
      (row) => cellsOf(row).filter((cell) => textOf(cell).trim() !== '').length < 2,
    );
    const isProse = rows.some((row) => cellsOf(row).some((cell) => textOf(cell).length > 240));
    if (isLayout && rows.length === 1) {
      // A table of a single cell centres a couplet as a block.
      const lines = splitLines(this.inlines([element], context.styles));
      const filled = lines.filter((line) => plainText(line).trim() !== '');
      if (filled.length > 1 && filled.every((line) => squash(plainText(line)).length < 72)) {
        for (const block of versesFromLines(lines.map((line) => this.verseLine(line, 0, false))))
          this.push(block);
        return;
      }
    }
    if (isLayout || isProse) {
      for (const row of rows) for (const cell of cellsOf(row)) this.container(cell, context);
      return;
    }
    const cells = rows.map((row) =>
      cellsOf(row).map((cell) => collapseInlines(this.inlines([cell], context.styles))),
    );
    const isHeader = (row: Element) => cellsOf(row).every((cell) => cell.tagName === 'th');
    this.push({
      type: 'table',
      rows: cells.filter((row) => row.some((cell) => cell.length > 0)),
      ...(isHeader(rows[0]!) && { headerRow: true }),
    });
  }

  private isContents(element: Element): boolean {
    if (!/^(table|ul|ol|dl|p|nav)$/.test(element.tagName)) return false;
    if (element.tagName === 'nav') return true;
    const links = [...descendants(element)].filter(
      (inner) => inner.tagName === 'a' && attribute(inner, 'href'),
    );
    const internal = links.filter(isInternalLink);
    if (internal.length === 0) return false;
    const rows = [...descendants(element)].filter(
      (inner) => inner.tagName === 'tr' || inner.tagName === 'li',
    );
    if (rows.length >= 3 && internal.length >= rows.length * 0.6) return true;
    const linked = internal.reduce((sum, link) => sum + squash(textOf(link)).length, 0);
    return linked > squash(textOf(element)).length * 0.5;
  }

  private contents(element: Element): void {
    const rows = [...descendants(element)].filter((inner) => inner.tagName === 'tr');
    for (const scope of rows.length > 0 ? rows : [element]) {
      const links = [...descendants(scope)].filter(isInternalLink);
      for (const link of links) {
        this.noteContentsTitle(link, squash(textOf(links.length === 1 ? scope : link)));
      }
    }
    const text = squash(textOf(element));
    this.flows.push({ type: 'contents', text });
  }

  private noteContentsTitle(link: Element, title: string): void {
    const target = decodeURIComponent(attribute(link, 'href').slice(1));
    if (!this.contentsTitles.has(target)) this.contentsTitles.set(target, title);
  }
}

/** Prose on a new line with an indent of hard spaces. */
const isIndentedProse = (line: string) => /^\s*(\u00a0\s*){2,}\S.{100,}/s.test(line);

/** Two line breaks in a row begin a paragraph, whatever the markup, as does one before an indent. */
function paragraphsOf(lines: Inline[][]): Inline[][] {
  const parts: Inline[][] = [[]];
  for (const line of lines) {
    if (isIndentedProse(plainText(line)) && parts.at(-1)!.length > 0) parts.push([]);
    const part = parts.at(-1)!;
    if (plainText(line).trim() !== '') {
      if (part.length > 0) part.push({ text: '', break: true });
      part.push(...line);
    } else if (part.length > 0) parts.push([]);
  }
  return parts.map(collapseInlines).filter((part) => part.length > 0);
}

/** The author named in a `<cite>` that ends a poem. */
function creditOf(element: Element): string | undefined {
  const cite = [...descendants(element)].filter((inner) => inner.tagName === 'cite').at(-1);
  const credit = cite && squash(textOf(cite));
  return credit && squash(textOf(element)).endsWith(credit) ? credit : undefined;
}

/** Links within the document, other than footnote references such as "[3]" or "*". */
function isInternalLink(element: Element): boolean {
  return (
    element.tagName === 'a' &&
    attribute(element, 'href').startsWith('#') &&
    !/^\W*(\d{1,3}|[a-z])?\W*$/i.test(textOf(element))
  );
}

/** Private-use mark between a drop cap and the capitals that follow it; never leaves this file. */
const LEAD_IN = '\ue000';

function resolveLeadIn(runs: Inline[]): Inline[] {
  const at = runs.findIndex((run) => run.text.includes(LEAD_IN));
  if (at < 0) return runs;
  const initial = runs
    .slice(0, at)
    .map((run) => run.text)
    .join('')
    .trim();
  runs.forEach((run) => (run.text = run.text.replaceAll(LEAD_IN, '')));
  const run = runs.slice(at).find(({ text }) => text.trim() !== '');
  if (run) {
    run.text = run.text.replace(
      /^(\s*)([\p{Lu}'’]+)(?!\p{Ll})(\.? \p{Lu}[\p{Lu}'’]+(?!\p{Ll}))?/u,
      (_, space: string, word: string, next = '') => {
        // "MR. BENNET was" leads in with a name; "I AWOKE" and "IT is" do not.
        const isTitle = /^(mr|mrs|dr|miss|sir|lady|lord|colonel|captain)$/i.test(
          initial.replace(/\W/g, '') + word,
        );
        const following = isTitle
          ? next.slice(0, next.indexOf(' ') + 2) + next.slice(next.indexOf(' ') + 2).toLowerCase()
          : next;
        const lower = word.toLowerCase();
        const missing = initial === '' || /^["“'‘]$/.test(initial);
        return (
          space + (missing ? lower.replace(/\p{L}/u, (c) => c.toUpperCase()) : lower) + following
        );
      },
    );
  }
  return runs;
}

/** Capitals set small directly after a capital: "A<small>CTRESS</small>". */
function isFauxSmallCaps(before: string, text: string): boolean {
  return /(\p{Lu}|^\s*\p{Lu}\s)$/u.test(before) && /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
}

function isLetter(blocks: Block[]): boolean {
  const first = blocks.find((block) => block.type === 'paragraph');
  const opening = first ? plainText(first.inlines) : '';
  return (
    /^["“'‘]?(my )?(very )?(dear(est)?|sir|madam|dear sir|honou?red)\b/i.test(opening) ||
    blocks.some((block) => block.type === 'attribution')
  );
}
