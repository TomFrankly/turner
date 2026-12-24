import type { Inline, InlineStyle } from '@turner/core';

const SPACE = /[ \t\r\n\f\u00a0\u2002\u2003\u2009\u200a\u202f\ufeff]+/g;

export function sameStyles(a: Inline, b: Inline): boolean {
  const x = a.styles ?? [];
  const y = b.styles ?? [];
  return x.length === y.length && x.every((style) => y.includes(style));
}

/** Whether two runs differ in nothing but their text. An equation is always a run of its own. */
function sameRun(a: Inline, b: Inline): boolean {
  return sameStyles(a, b) && a.link === b.link && !a.equation && !b.equation;
}

export function makeInline(
  text: string,
  styles: readonly InlineStyle[],
  lineBreak = false,
): Inline {
  return {
    text,
    ...(styles.length > 0 && { styles: [...styles] }),
    ...(lineBreak && { break: true }),
  };
}

/** Merges neighbouring runs of the same style and link, and removes empty ones. */
export function mergeInlines(inlines: readonly Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const run of inlines) {
    const last = out.at(-1);
    if (last?.break && run.text === '') continue; // Blank lines within a paragraph are padding.
    if (last && !last.break && (sameRun(last, run) || run.text === '')) {
      last.text += run.text;
      if (run.break) last.break = true;
    } else if (run.text !== '' || (run.break && last)) {
      out.push({ ...run, ...(run.styles && { styles: [...run.styles] }) });
    }
  }
  return out;
}

/**
 * Collapses whitespace as HTML does, but across run boundaries: a space survives in the run where
 * it first appears. Spaces next to a forced break and at either end are removed.
 */
export function collapseInlines(inlines: readonly Inline[]): Inline[] {
  let pendingSpace = true; // Swallows leading space.
  const out: Inline[] = [];
  for (const run of inlines) {
    let text = run.text.replace(SPACE, ' ');
    if (pendingSpace && text.startsWith(' ')) text = text.slice(1);
    if (text !== '') pendingSpace = text.endsWith(' ');
    if (run.break) pendingSpace = true;
    out.push({ ...run, text });
  }
  // A trailing space may sit several runs before the break or the end.
  let trimming = true;
  for (let i = out.length - 1; i >= 0; i--) {
    const run = out[i]!;
    if (run.break) trimming = true;
    if (!trimming) continue;
    run.text = run.text.trimEnd();
    if (run.text !== '') trimming = false;
  }
  const merged = mergeInlines(out);
  while (merged.length > 0 && merged[0]!.text === '') merged.shift();
  while (merged.length > 0 && merged.at(-1)!.text === '') merged.pop();
  const last = merged.at(-1);
  if (last) delete last.break;
  return merged;
}

/** Splits at forced breaks. Lines keep their raw whitespace, so that indentation can be measured. */
export function splitLines(inlines: readonly Inline[]): Inline[][] {
  const lines: Inline[][] = [[]];
  for (const { break: lineBreak, ...run } of inlines) {
    if (run.text !== '') lines.at(-1)!.push(run);
    if (lineBreak) lines.push([]);
  }
  return lines;
}

export function plainText(inlines: readonly Inline[]): string {
  return inlines.map((run) => run.text + (run.break ? '\n' : '')).join('');
}
