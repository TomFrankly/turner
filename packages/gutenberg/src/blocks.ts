import type { Block, Inline, VerseLine } from '@turner/core';
import { collapseInlines, plainText } from '@turner/prose';

export const ORNAMENT = '* * *';

/** A line of asterisks or similar, as between scenes. */
export function isOrnament(text: string): boolean {
  // Rows of full points, set apart as points are not when somebody falls silent.
  if (/^\s*\.(\s+\.){4,}\s*$/.test(text)) return true;
  return /^[\s*·•~⁂❦☙_—–-]*$/.test(text) && /[*·•~⁂❦☙]|([_—–-]\s*){3}/.test(text);
}

/** A short paragraph such as "—Milton" directly under a quotation or verse. */
export function attributionOf(inlines: Inline[], previous: Block | undefined): Block | undefined {
  if (previous?.type !== 'quote' && previous?.type !== 'verse') return undefined;
  const text = plainText(inlines);
  return /^(—|--)\s?[\p{L}“"]/u.test(text) && text.length < 100 && !/["”]$/.test(text)
    ? { type: 'attribution', inlines }
    : undefined;
}

const CREDITED =
  /^(.*[.!?…]["”’]?)\s?—\s?(?=(?:\p{Lu}[\p{Lu}.'’ ]{3,}|[\p{L}'’ ]{4,40}\.$))(.{4,70})$/su;

/** An epigraph with its author on the same line: "…of a bear not yet killed.”—FULLER." */
export function epigraphOf(block: Block | undefined): Block[] | undefined {
  if (block?.type !== 'paragraph') return undefined;
  const text = plainText(block.inlines);
  const match = CREDITED.exec(text);
  if (!match) return undefined;
  const credit = match[2]!;
  const from = text.length - credit.length;
  // "He was gone.—So she said." is a sentence; a title without its author is in italics.
  const isTitle = block.inlines.at(-1)?.text.trim() === '.' || endsItalic(block.inlines);
  if (!/^\p{Lu}[\p{Lu}.'’ ]{3,}/u.test(credit) && !isTitle) return undefined;
  const quoted = sliceInlines(block.inlines, 0, match[1]!.length);
  return [
    { type: 'quote', variant: 'extract', blocks: [{ type: 'paragraph', inlines: quoted }] },
    { type: 'attribution', inlines: [{ text: '—' }, ...sliceInlines(block.inlines, from)] },
  ];
}

const endsItalic = (inlines: Inline[]) =>
  inlines.findLast((run) => /\p{L}/u.test(run.text))?.styles?.includes('italic') === true;

function sliceInlines(inlines: Inline[], from: number, to = Infinity): Inline[] {
  let at = 0;
  const out: Inline[] = [];
  for (const run of inlines) {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    at += run.text.length + (run.break ? 1 : 0);
    if (text) out.push({ ...run, text });
  }
  return collapseInlines(out);
}

/**
 * One verse block per stanza; blank lines separate stanzas. Indents become relative to the
 * leftmost line of the whole poem.
 */
export function versesFromLines(lines: VerseLine[]): Block[] {
  const filled = lines.filter((line) => line.inlines.length > 0);
  if (filled.length === 0) return [];

  const stanzas: VerseLine[][] = [[]];
  for (const line of lines) {
    if (line.inlines.length > 0) stanzas.at(-1)!.push(line);
    else if (stanzas.at(-1)!.length > 0) stanzas.push([]);
  }

  const blocks: Block[] = [];
  for (const stanza of stanzas) {
    if (stanza.length === 0) continue;
    if (stanza.length === 1 && isOrnament(plainText(stanza[0]!.inlines))) {
      blocks.push({ type: 'break', ornament: ORNAMENT });
      continue;
    }
    const last = stanza.at(-1)!;
    const credit =
      stanza.length > 1 &&
      (last.inlines.some((run) => run.styles?.includes('italic')) ||
        // "—CHAUCER."
        /^—\s?\p{Lu}[\p{Lu}.'’ ]{2,40}$/u.test(plainText(last.inlines).trim())) &&
      (/^—\s?[\p{L}\d“]/u.test(plainText(last.inlines)) ||
        // "KEPLER (quoted in …)" at the far right.
        (/^\p{Lu}{3,}/u.test(plainText(last.inlines)) &&
          stanza.slice(0, -1).every(({ indent }) => indent + 6 <= last.indent)));
    if (credit) stanza.pop();
    blocks.push({ type: 'verse', lines: stanza });
    if (credit) blocks.push({ type: 'attribution', inlines: collapseInlines(last.inlines) });
  }
  const indents = blocks.flatMap((block) =>
    block.type === 'verse' ? block.lines.map((line) => line.indent) : [],
  );
  const margin = Math.min(...indents);
  for (const block of blocks) {
    if (block.type === 'verse') for (const line of block.lines) line.indent -= margin;
  }
  return blocks;
}
