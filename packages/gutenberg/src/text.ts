import type { Inline, VerseLine } from '@octavo/core';
import { isOrnament, ORNAMENT, attributionOf, versesFromLines } from './blocks.ts';
import type { DropListener, Flow, Source } from './flow.ts';
import { interpretHeading, looksLikeHeading } from './headings.ts';
import { collapseInlines, makeInline } from './inline.ts';

interface Chunk {
  lines: string[];
  /** Blank lines before it. */
  space: number;
}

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
  for (const line of body.split('\n')) {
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
  let firstContentsEntry: string | undefined;
  let inContents = false;

  for (const { lines, space } of chunks) {
    const text = lines.map((line) => line.trim()).join(' ');
    if (/^\[(illustration|picture)\b[\s\S]*\]$/i.test(text)) {
      onDrop('illustration', text);
      continue;
    }
    if (inContents) {
      const entry = entryKey(lines[0]!);
      if (firstContentsEntry === undefined) firstContentsEntry = entry;
      else if (lines.length === 1 && entry === firstContentsEntry) inContents = false;
      if (inContents) {
        flows.push({ type: 'contents', text });
        continue;
      }
    }
    if (isOrnament(text)) {
      flows.push({ type: 'block', block: { type: 'break', ornament: ORNAMENT } });
      continue;
    }
    const level = headingLevel(lines, space);
    if (level !== undefined) {
      const heading = stripMarks(text);
      inContents = interpretHeading(heading).type === 'contents';
      firstContentsEntry = undefined;
      flows.push({ type: 'heading', level, inlines: [{ text: heading }], anchors: [] });
      continue;
    }
    if (space >= 3) flows.push({ type: 'gap', rule: false });
    pushBlock(flows, lines);
  }
  return { flows, contentsTitles: new Map() };
}

const entryKey = (line: string) => line.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const stripMarks = (text: string) => text.replace(/(^|\W)[_=]|[_=](?=\W|$)/g, '$1');

function headingLevel(lines: string[], space: number): number | undefined {
  if (lines.length > 3 || space < 1) return undefined;
  const text = stripMarks(lines.map((line) => line.trim()).join(' '));
  if (text.length > 100) return undefined;
  const { type } = interpretHeading(text);
  if (looksLikeHeading(text)) return type === 'part' ? 1 : type === 'number' ? 3 : 2;
  if (space < 2) return undefined;
  if (type === 'transcription' || type === 'ending') return 2;
  const isCapitals = /\p{Lu}{2}/u.test(text) && !/\p{Ll}/u.test(text);
  const isTitleLike =
    space >= 3 && lines.length === 1 && /^\p{Lu}/u.test(text) && !/[.,;:!?"”'’—-]$/.test(text);
  return isCapitals || isTitleLike ? 2 : undefined;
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
      block: { type: 'attribution', inlines: collapseInlines(styled[0]!) },
    });
    return;
  }
  if (isVerse) {
    const verse = styled.map((inlines, i): VerseLine => ({
      indent: indents[i]! / 2,
      inlines: collapseInlines(inlines),
    }));
    for (const block of versesFromLines(verse)) flows.push({ type: 'block', block });
    return;
  }
  const inlines = collapseInlines(styled.flatMap((line) => [...line, { text: '\n' }]));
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
function readMarks(lines: string[]): Inline[][] {
  const text = lines.join('\n');
  const italics = (text.match(/_/g)?.length ?? 0) % 2 === 0;
  const out: Inline[][] = [[]];
  let italic = false;
  let bold = false;
  let buffer = '';
  const flush = () => {
    if (buffer)
      out
        .at(-1)!
        .push(
          makeInline(buffer, [
            ...(italic ? (['italic'] as const) : []),
            ...(bold ? (['bold'] as const) : []),
          ]),
        );
    buffer = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\n') {
      flush();
      out.push([]);
    } else if (c === '_' && italics && !/__/.test(text.slice(i - 1, i + 2))) {
      flush();
      italic = !italic;
    } else if (c === '=' && (bold || /^=\S[^=\n]*=(?!\w)/.test(text.slice(i)))) {
      flush();
      bold = !bold;
    } else {
      buffer += c;
    }
  }
  flush();
  return out;
}
