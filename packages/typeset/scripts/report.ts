/**
 * Measures the typography of a whole book: spacing, hyphens, page depths.
 *
 *   npx tsx packages/typeset/scripts/report.ts books/<slug>/book.json
 */
import { readFile } from 'node:fs/promises';
import type { Book } from '@octavo/core';
import { loadBundledFont } from '../src/node.ts';
import { measureBook } from '../src/report.ts';
import { pageMetrics } from '../src/style.ts';
import { BookTypesetter } from '../src/typesetter.ts';

const book = JSON.parse(await readFile(process.argv[2]!, 'utf8')) as Book;
const typesetter = await BookTypesetter.create({
  loadFont: loadBundledFont,
  languages: [book.meta.language],
});
const started = performance.now();
const laidOut = typesetter.layout(book);
const elapsed = performance.now() - started;
const { style } = typesetter;
const { lines: full, measure } = pageMetrics(style);
const lines = measureBook(laidOut, style, typesetter.faces());

const quantiles = (values: number[]): string => {
  const sorted = [...values].sort((a, b) => a - b);
  return [0, 0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99, 1]
    .map((q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!.toFixed(3))
    .join('  ');
};
const mean = (line: { spaces: number[] }): number =>
  line.spaces.reduce((a, b) => a + b, 0) / line.spaces.length;

const justified = lines.filter((l) => !l.last && l.spaces.length > 0);
const byPage = new Map<number, typeof lines>();
for (const l of lines) byPage.set(l.page, [...(byPage.get(l.page) ?? []), l]);
const hyphenated = lines.map((l) => l.text.endsWith('\u00ad'));
let longest = 0;
let current = 0;
for (const h of hyphenated) longest = Math.max(longest, (current = h ? current + 1 : 0));

const depths = new Map<string, number>();
let unequal = 0;
let widows = 0;
let orphans = 0;
let turned = 0;
for (const page of laidOut.pages) {
  const set = byPage.get(page.index);
  if (!set) continue;
  const depth = set.at(-1)!.row + 1;
  const next = laidOut.pages[page.index + 1];
  const continues = next?.kind === 'body';
  if (!continues) continue;
  const key = depth === full ? 'full' : depth > full ? `+${depth - full}` : String(depth - full);
  depths.set(key, (depths.get(key) ?? 0) + 1);
  const facing = byPage.get(page.index + 1);
  if (page.index % 2 === 1 && facing && laidOut.pages[page.index + 2]?.kind === 'body') {
    if (facing.at(-1)!.row + 1 !== depth) unequal++;
  }
  if (facing) {
    if (facing[0]!.last && !set.at(-1)!.last) widows++;
    if (!set.at(-1)!.last && (set.length < 2 || set.at(-2)!.last)) orphans++;
    if (set.at(-1)!.text.endsWith('\u00ad')) turned++;
  }
}

console.log(
  `${laidOut.pages.length} pages of ${full} lines, ${measure} pt wide, in ${(elapsed / 1000).toFixed(2)} s`,
);
console.log(
  `${lines.length} lines; ${hyphenated.filter(Boolean).length} hyphenated (${((100 * hyphenated.filter(Boolean).length) / lines.length).toFixed(1)}%), at most ${longest} in succession`,
);
console.log('                     min    1%     5%     25%    50%    75%    95%    99%    max');
console.log(`word space (em)      ${quantiles(justified.map(mean))}`);
console.log(`glyph scale          ${quantiles(justified.map((l) => l.scaleX))}`);
console.log(
  `last line (measure)  ${quantiles(lines.filter((l) => l.last).map((l) => (l.right - l.left) / measure))}`,
);
console.log(
  `page depths ${[...depths].map(([k, v]) => `${k}: ${v}`).join(', ')}; unequal facing pages ${unequal}`,
);
console.log(`widows ${widows}, orphans ${orphans}, hyphens at page ends ${turned}`);
const loose = justified.filter((l) => mean(l) > 0.4).sort((a, b) => mean(b) - mean(a));
console.log(`lines looser than 0.4 em: ${loose.length}`);
for (const l of loose.slice(0, 12))
  console.log(`  p. index ${l.page}, line ${l.row + 1}: ${mean(l).toFixed(2)}  ${l.text}`);
