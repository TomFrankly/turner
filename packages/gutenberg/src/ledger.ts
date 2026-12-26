import type { Block, Inline } from '@turner/core';

const AMOUNT = '[$£]?\\s*\\d[\\d.,]*[½¼¾⅓⅔]?[.,]?';
const ENTRY = new RegExp(`^\\s*(.*?)(?:[,.]*\\.{2,}[,.]*|,\\.\\s)\\s*(${AMOUNT})(?:\\s+(\\S.*))?$`);
const LONE_AMOUNT = new RegExp(`^\\s*(${AMOUNT})\\s*$`);
const RULE = /^\s*[—–_=-]{2,}\s*(.*)$/;

/**
 * Accounts set with spaces and leaders, "Laths,......... 1.25  Dear at that.", as a table of item, amount
 * and remark. Undefined if the lines are anything else.
 */
export function ledgerFromLines(lines: string[]): Block | undefined {
  const filled = lines.filter((line) => line.trim() !== '');
  const entries = filled.filter((line) => ENTRY.test(line));
  if (entries.length < filled.length / 3 || !entries.some((line) => /\.{4,}/.test(line))) return;
  if (!filled.some((line) => /[$£]\s*\d|\d\.\d\d/.test(line))) return;

  const rows: [string, string, string][] = [];
  const amountColumn = Math.min(
    ...entries.map((line) => line.search(/\.{2,}/)).filter((column) => column >= 0),
  );
  // The first line of an item that takes two.
  let begun = '';
  const finishItem = () => {
    if (begun) rows.push([begun, '', '']);
    begun = '';
  };
  const remark = (text: string) => {
    const last = rows.at(-1);
    if (last) last[2] = `${last[2]} ${text}`.trim();
  };
  for (const line of lines) {
    const text = line.trim().replace(/\s+/g, ' ');
    const entry = ENTRY.exec(line);
    const amount = LONE_AMOUNT.exec(line)?.[1];
    const rule = RULE.exec(line);
    if (text === '') finishItem();
    else if (entry) {
      const [, item = '', sum = '', note = ''] = entry;
      rows.push([
        `${begun} ${item.trim().replace(/\s+/g, ' ')}`.trim(),
        tidy(note ? sum.replace(/[.,]$/, '') : sum),
        note.trim().replace(/\s+/g, ' '),
      ]);
      begun = '';
    } else if (amount !== undefined) rows.push(['', tidy(amount), '']);
    else if (rule) remark(rule[1]!.trim());
    else if (line.search(/\S/) > amountColumn) remark(text);
    else {
      begun = `${begun} ${text}`.trim();
      if (text.endsWith(':')) finishItem();
    }
  }
  finishItem();
  const hasRemarks = rows.some(([, , note]) => note !== '');
  const cell = (text: string): Inline[] => (text ? [{ text }] : []);
  return {
    type: 'table',
    rows: rows.map((row) => row.slice(0, hasRemarks ? 3 : 2).map(cell)),
  };
}

const tidy = (amount: string) => amount.replace(/^([$£])\s+/, '$1');
