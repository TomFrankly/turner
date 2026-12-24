import type { Inline, InlineStyle, VerseLine } from '@turner/core';
import { collapseInlines, makeInline } from '@turner/prose';
import { isOrnament, ORNAMENT, attributionOf, versesFromLines } from './blocks.ts';
import type { DropListener, Flow, Source } from './flow.ts';
import { mostCommon } from './structure.ts';
import { interpretHeading, looksLikeHeading } from './headings.ts';

interface Chunk {
  lines: string[];
  /** Blank lines before it. */
  space: number;
}

/** Layout marks some transcribers leave behind: "/*", "c/", and the borders of boxes. */
const PROOFING_MARK = /^\s*(\/[a-z*#$]|[a-z*#$]\/|\+[-=+]+\+)\s*$/i;
const START = /^\s*\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG.*$/im;
const END =
  /^\s*(\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG|End of (the )?Project Gutenberg).*$/im;

/** Separates the licence and catalogue record from the book. */
export function splitBoilerplate(text: string): { header: string; body: string; footer: string } {
  const start = START.exec(text);
  const from = start ? start.index + start[0].length : 0;
  const rest = text.slice(from);
  const end = END.exec(rest);
  return {
    header: text.slice(0, start?.index ?? 0),
    body: end ? rest.slice(0, end.index) : rest,
    footer: end ? rest.slice(end.index) : '',
  };
}

function chunksOf(body: string): Chunk[] {
  const chunks: Chunk[] = [];
  let space = 4;
  let open = false;
  for (const raw of body.split('\n')) {
    if (PROOFING_MARK.test(raw)) continue;
    const line = raw.replace(/^(\s*)\|(.*)\|\s*$/, '$1$2');
    if (line.trim() === '') {
      space++;
      open = false;
    } else if (open) {
      chunks.at(-1)!.lines.push(line);
    } else {
      chunks.push({ lines: [line], space });
      open = true;
      space = 0;
    }
  }
  return chunks;
}

/** Reads the conventions of plain-text transcriptions: _italic_, =bold=, indented verse. */
export function readText(body: string, onDrop: DropListener): Source {
  const flows: Flow[] = [];
  const chunks = chunksOf(body.replace(/\r\n?/g, '\n').replace(/\t/g, '        '));
  const usualSpace = mostCommon(chunks.map((chunk) => chunk.space));
  let contents = new ContentsList();
  let inContents = false;

  for (const { lines, space } of chunks) {
    const text = lines.map((line) => line.trim()).join(' ');
    if (/^\[(illustration|picture)\b[\s\S]*\]$/i.test(text)) {
      onDrop('illustration', text);
      continue;
    }
    if (inContents) {
      if (!contents.isOver(lines, text)) {
        flows.push({ type: 'contents', text });
        continue;
      }
      inContents = false;
    }
    if (isOrnament(text)) {
      flows.push({ type: 'block', block: { type: 'break', ornament: ORNAMENT } });
      continue;
    }
    const level = headingLevel(lines, space, contents.entries);
    if (level !== undefined) {
      const heading = stripMarks(text);
      if (interpretHeading(heading).type === 'contents') {
        contents = new ContentsList();
        inContents = true;
      }
      flows.push({ type: 'heading', level, inlines: [{ text: heading }], anchors: [] });
      continue;
    }
    if (space > usualSpace) flows.push({ type: 'gap', rule: false });
    pushBlock(flows, lines);
  }
  return { flows, contentsTitles: new Map() };
}

/**
 * Recognises the end of a contents list. Its entries look like the headings they announce, so the
 * list ends where its first entry comes round again, or where prose begins.
 */
class ContentsList {
  readonly entries = new Set<string>();
  private first: string | undefined;

  isOver(lines: string[], text: string): boolean {
    const entry = entryKey(text);
    const isProse = text.length > 160 && lines[0]!.length > 55 && !/\s\d+$/.test(lines[0]!);
    const isRepeated =
      this.first !== undefined &&
      entry !== '' &&
      (entry === this.first || this.first.startsWith(`${entry} `));
    if (isProse || isRepeated) return true;
    this.first ??= entryKey(lines[0]!);
    for (const line of [text, ...lines]) this.entries.add(entryKey(line));
    return false;
  }
}

const entryKey = (line: string) =>
  line
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const stripMarks = (text: string) => text.replace(/(^|\W)[_=]|[_=](?=\W|$)/g, '$1');

function headingLevel(lines: string[], space: number, listed: Set<string>): number | undefined {
  if (lines.length > 3 || space < 1) return undefined;
  const text = stripMarks(lines.map((line) => line.trim()).join(' '));
  if (text.length > 200) return undefined;
  const { type, kind } = interpretHeading(text);
  // Long chapter titles run on, but then white space sets them apart.
  if (looksLikeHeading(text, space >= 2 ? 200 : 90)) {
    return type === 'part' ? 1 : type === 'number' ? 3 : 2;
  }
  if (space < 2) return undefined;
  if (listed.has(entryKey(text)) || type === 'transcription' || type === 'ending') return 2;
  if (text.length > 100) return undefined;
  const isCapitals = /\p{Lu}{2}/u.test(text) && !/\p{Ll}/u.test(text);
  const isTitleLike =
    space >= 3 && lines.length === 1 && /^\p{Lu}/u.test(text) && !/[.,;:!?"”'’—-]$/.test(text);
  // Without a contents list to vouch for it, rank it below the chapters if there are any.
  return isCapitals || isTitleLike ? (kind ? 2 : 3) : undefined;
}

function pushBlock(flows: Flow[], lines: string[]): void {
  const indents = lines.map((line) => /^ */.exec(line)![0].length);
  const isIndented = indents.every((indent) => indent >= 2);
  const width = Math.max(...lines.map((line) => line.trim().length));
  // Prose is filled to about 70 columns; lines that all stop short were broken on purpose.
  const isVerse = isIndented
    ? width < 60 || lines.length === 1
    : lines.length >= 3 && lines.slice(0, -1).every((line) => line.length < 52);

  const styled = readMarks(lines);
  if (isIndented && /^—|^--/.test(lines[0]!.trim()) && lines.length === 1) {
    flows.push({
      type: 'block',
      block: { type: 'attribution', inlines: collapseInlines(styled) },
    });
    return;
  }
  if (isVerse) {
    const verse = splitAtNewlines(styled).map((inlines, i): VerseLine => ({
      indent: indents[i]! / 2,
      inlines: collapseInlines(inlines),
    }));
    for (const block of versesFromLines(verse)) flows.push({ type: 'block', block });
    return;
  }
  const inlines = collapseInlines(styled);
  if (isIndented) {
    const last = flows.at(-1);
    const paragraph = { type: 'paragraph' as const, inlines };
    if (last?.type === 'block' && last.block.type === 'quote') last.block.blocks.push(paragraph);
    else
      flows.push({
        type: 'block',
        block: { type: 'quote', variant: 'extract', blocks: [paragraph] },
      });
    return;
  }
  const previous = flows.at(-1);
  const attribution = attributionOf(
    inlines,
    previous?.type === 'block' ? previous.block : undefined,
  );
  flows.push({ type: 'block', block: attribution ?? { type: 'paragraph', inlines } });
}

/** Resolves _italic_ and =bold=, which may run over line ends but never over paragraphs. */
function readMarks(lines: string[]): Inline[] {
  const text = lines.join('\n').replace(/(?<!_)__(?!_)/g, '_');
  const italicsPair = (text.match(/_/g)?.length ?? 0) % 2 === 0;
  const out: Inline[] = [];
  const styles = new Set<InlineStyle>();
  let from = 0;
  const toggle = (style: InlineStyle, at: number) => {
    if (at > from) out.push(makeInline(text.slice(from, at), [...styles]));
    from = at + 1;
    if (!styles.delete(style)) styles.add(style);
  };
  for (let i = 0; i < text.length; i++) {
    const isBlank = text[i - 1] === '_' || text[i + 1] === '_'; // "____", a space to fill in.
    if (text[i] === '_' && italicsPair && !isBlank) toggle('italic', i);
    if (text[i] === '=' && (styles.has('bold') || /^=\S[^=\n]*=(?!\w)/.test(text.slice(i)))) {
      toggle('bold', i);
    }
  }
  if (from < text.length) out.push(makeInline(text.slice(from), [...styles]));
  return out;
}

function splitAtNewlines(inlines: Inline[]): Inline[][] {
  const lines: Inline[][] = [[]];
  for (const run of inlines) {
    run.text.split('\n').forEach((text, i) => {
      if (i > 0) lines.push([]);
      if (text) lines.at(-1)!.push({ ...run, text });
    });
  }
  return lines;
}
