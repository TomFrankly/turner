/**
 * Lays out a book ahead of time, so that an app can ship the result instead of computing it.
 *
 *   npx tsx packages/typeset/scripts/layout.ts books/<slug>/book.json <output.json>
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Book } from '@octavo/core';
import { createTypesetter } from '../src/index.ts';
import { loadBundledFont } from '../src/node.ts';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: layout.ts <book.json> <output.json>');
  process.exit(1);
}

const book = JSON.parse(await readFile(input, 'utf8')) as Book;
const typesetter = await createTypesetter({
  loadFont: loadBundledFont,
  languages: [book.meta.language],
});
const started = performance.now();
const laidOut = typesetter.layout(book);
const seconds = ((performance.now() - started) / 1000).toFixed(1);
const json = JSON.stringify(laidOut);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, json);
console.log(
  `${laidOut.pages.length} pages in ${seconds} s, ${(json.length / 1e6).toFixed(1)} MB → ${output}`,
);
