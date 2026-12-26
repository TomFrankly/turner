import type { Block, Inline } from '@turner/core';
import { splitLines } from '@turner/prose';

/**
 * What Notion has no blocks for is told by how lines begin, within any block of text. It looks right in Notion too:
 *
 * - A blank line starts another paragraph.
 * - Lines that begin with an em space are verse. Further em and en spaces indent them more.
 * - Lines that begin with three tabs or more are centred, as an inscription is, and those with six stand at the right,
 *   as a signature does.
 * - Text on the next line after any of these, without a blank line between, continues the paragraph they interrupted.
 * - A line of three asterisks is an ornament between scenes, and a single asterisk a pause.
 */
export type LineKind = 'plain' | 'verse' | 'centred' | 'right';

const VERSE = /^\u2003[\u2003\u2002]*/;
const TABS = /^\t{3,}/;
/** Web pages begin whole paragraphs with an em space, which are not verse. */
const LONGEST_VERSE = 120;

export const CENTRED = '\t\t\t';
export const RIGHT = '\t\t\t\t\t\t';

/** The spaces that verse with this indent, in ems and to the half, begins with. */
export const verseLead = (indent: number): string => {
  const halves = Math.max(0, Math.round(indent * 2));
  return '\u2003'.repeat(1 + Math.floor(halves / 2)) + (halves % 2 ? '\u2002' : '');
};

const textOf = (line: readonly Inline[]): string => line.map((run) => run.text).join('');

function kindOf(text: string): LineKind {
  if (VERSE.test(text) && text.length <= LONGEST_VERSE) return 'verse';
  const tabs = TABS.exec(text)?.[0].length ?? 0;
  return tabs >= RIGHT.length ? 'right' : tabs > 0 ? 'centred' : 'plain';
}

function indentOf(text: string): number {
  const lead = [...(VERSE.exec(text)?.[0] ?? '')];
  return lead.reduce((sum, space) => sum + (space === '\u2002' ? 0.5 : 1), -1);
}

const PAUSE = /^\s*(?:\*|\*\s*\*\s*\*|⁂)\s*$/;

const isBlank = (line: readonly Inline[]): boolean =>
  textOf(line).trim() === '' && !line.some((run) => run.equation);

/** Lines between blank ones. */
export function groupLines(runs: readonly Inline[]): Inline[][][] {
  const groups: Inline[][][] = [[]];
  for (const line of splitLines(runs)) {
    if (!isBlank(line)) groups.at(-1)!.push(line);
    else if (groups.at(-1)!.length > 0) groups.push([]);
  }
  return groups.filter((group) => group.length > 0);
}

export const joinLines = (lines: readonly Inline[][]): Inline[] =>
  lines.flatMap((line, i) =>
    line.map((run, k) =>
      k === line.length - 1 && i < lines.length - 1 ? { ...run, break: true } : run,
    ),
  );

/** Reads one group. `polish` tidies the runs of what belongs together, and may leave nothing. */
export function readGroup(
  lines: readonly Inline[][],
  polish: (runs: Inline[]) => Inline[],
): Block[] {
  if (lines.length === 1 && PAUSE.test(textOf(lines[0]!))) {
    const text = textOf(lines[0]!).trim();
    return [text === '*' ? { type: 'break' } : { type: 'break', ornament: text }];
  }
  const parts: { kind: LineKind; lines: Inline[][] }[] = [];
  for (const line of lines) {
    const kind = kindOf(textOf(line));
    const last = parts.at(-1);
    if (last?.kind === kind) last.lines.push(line);
    else parts.push({ kind, lines: [line] });
  }
  return parts.flatMap(({ kind, lines }, i): Block[] => {
    const inlines = polish(joinLines(lines));
    if (inlines.length === 0) return [];
    switch (kind) {
      case 'verse': {
        const indents = lines.map((line) => indentOf(textOf(line)));
        const polished = splitLines(inlines);
        return [
          {
            type: 'verse',
            lines: polished.map((line, k) => ({ indent: indents[k] ?? 0, inlines: line })),
          },
        ];
      }
      case 'centred':
        return [
          { type: 'quote', variant: 'inscription', blocks: [{ type: 'paragraph', inlines }] },
        ];
      case 'right':
        return [{ type: 'attribution', inlines }];
      case 'plain':
        return [{ type: 'paragraph', inlines, ...(i > 0 && { continuation: true }) }];
    }
  });
}
