import type { Block, Inline, VerseLine } from '@turner/core';
import { collapseInlines, plainText } from '@turner/prose';

export const ORNAMENT = '* * *';

/** A line of asterisks or similar, as between scenes. */
export function isOrnament(text: string): boolean {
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
      /^—\s?[\p{L}“]/u.test(plainText(last.inlines)) &&
      last.inlines.some((run) => run.styles?.includes('italic'));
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
