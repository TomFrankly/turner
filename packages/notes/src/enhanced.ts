import { FenceTracker } from './tags.ts';

/**
 * Notion's older "enhanced Markdown", in which every line is a block, tabs nest blocks, and colours stand in braces
 * at the end of a line. It is still what the API returns by default before version 2026-12-01.
 */

const MARKS =
  /\{(?:color|toggle)="[^"]*"[^{}\n]*\}\s*$|<empty-block\s*\/>|<mention-(?:user|page|database|data-source|agent|date)\b|<\/?(?:table_of_contents|synced_block(?:_reference)?)\b/m;

export const looksEnhanced = (markdown: string): boolean => MARKS.test(markdown);

const isListItem = (line: string): boolean => /^(?:[-*+]|\d+[.)])\s/.test(line);

/** Rewrites it with a blank line between blocks, and with tabs only where a list item holds the block. */
export function modernise(markdown: string): string {
  const out: string[] = [];
  /** For each level of tabs, whether the last block there was a list item. */
  const holders: boolean[] = [];
  const fences = new FenceTracker();
  let literal: { strip: number; pad: string } | null = null;
  let inMath = false;

  for (const line of markdown.split('\n')) {
    const tabs = /^\t*/.exec(line)![0].length;
    const wasLiteral: boolean = literal !== null;
    const isFence = fences.take(line);
    const isMathMark = !isFence && line.trim() === '$$';
    if (isFence || inMath || isMathMark) {
      if (!literal) {
        const pad = '\t'.repeat(holders.slice(0, tabs).filter(Boolean).length);
        literal = { strip: tabs, pad };
        out.push('');
      }
      if (isMathMark) inMath = !inMath;
      out.push(literal.pad + line.slice(Math.min(tabs, literal.strip)));
      continue;
    }
    if (wasLiteral) {
      literal = null;
      out.push('');
    }
    const text = line
      .slice(tabs)
      .replace(/\s*\{(?:color|toggle)="[^"]*"[^{}]*\}\s*$/, '')
      .replace(/\\([>{}])/g, '$1');
    if (text.trim() === '') continue;
    const pad = '\t'.repeat(holders.slice(0, tabs).filter(Boolean).length);
    holders.length = Math.min(holders.length, tabs);
    while (holders.length < tabs) holders.push(false);
    holders.push(isListItem(text));
    out.push(pad + text, '');
  }
  return out.join('\n');
}
