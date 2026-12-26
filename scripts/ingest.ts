/**
 * Turns a Project Gutenberg book into `book.json`.
 *
 *   npx tsx scripts/ingest.ts <ebook number | file> [--out books/<slug>] [--verbose]
 *
 * A book fetched by number is kept as `source.html` (or `source.txt`) in the output directory and
 * never fetched again. `books/overrides/<ebook number>.json` may correct what the parser makes of it,
 * and is found by the number wherever the book is written.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Block, Book } from '@turner/core';
import {
  parseGutenbergHtml,
  parseGutenbergText,
  type BookOverrides,
} from '../packages/gutenberg/src/index.ts';

const ROOT = resolve(import.meta.dirname, '..');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' }, verbose: { type: 'boolean', short: 'v', default: false } },
});
const [input] = positionals;
if (!input) {
  console.error(
    'Usage: npx tsx scripts/ingest.ts <ebook number | file> [--out books/<slug>] [--verbose]',
  );
  process.exit(1);
}

const source = /^\d+$/.test(input)
  ? await fromCatalogue(input)
  : { path: resolve(input), content: await readFile(input, 'utf8') };
const isHtml = /^\s*(<\?xml|<!doctype|<html)/i.test(source.content);
const parseSource = isHtml ? parseGutenbergHtml : parseGutenbergText;

const preliminary = parseSource(source.content);
const sourceDirectory = source.path && dirname(source.path);
const out = resolve(
  values.out ??
    (sourceDirectory && /^source\.\w+$/.test(source.path!.slice(sourceDirectory.length + 1))
      ? sourceDirectory
      : join(ROOT, 'books', slugify(preliminary.meta.title))),
);
await mkdir(out, { recursive: true });

const number = preliminary.meta.source?.id ?? (/^\d+$/.test(input) ? input : undefined);
const overridesPath = join(ROOT, 'books/overrides', `${number}.json`);
const { meta, ...options }: BookOverrides = existsSync(overridesPath)
  ? JSON.parse(await readFile(overridesPath, 'utf8'))
  : {};
const dropped = new Map<string, string[]>();
const book = parseSource(source.content, meta, {
  ...options,
  onDrop: (reason, text) => dropped.set(reason, [...(dropped.get(reason) ?? []), text]),
});

if (!source.path) await writeFile(join(out, isHtml ? 'source.html' : 'source.txt'), source.content);
await writeFile(join(out, 'book.json'), format(book));
report(book);

/** Fetches once, from the address the site offers for each format, HTML first. */
async function fromCatalogue(id: string): Promise<{ path?: string; content: string }> {
  const cached =
    values.out &&
    ['source.html', 'source.txt'].map((name) => join(values.out!, name)).find(existsSync);
  if (cached) return { path: resolve(cached), content: await readFile(cached, 'utf8') };
  for (const format of ['html.images', 'txt.utf-8']) {
    const response = await fetch(`https://www.gutenberg.org/ebooks/${id}.${format}`, {
      headers: { 'User-Agent': 'ebook-ingest/0.1' },
    });
    if (response.ok) return { content: await response.text() };
    if (response.status !== 404)
      throw new Error(`gutenberg.org answered ${response.status} for book ${id}`);
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error(`Book ${id} has neither HTML nor text`);
}

/** One block to a line: half the size of indented JSON, and changes to the text can still be read as a diff. */
function format({ meta, sections }: Book): string {
  const text = sections.map(({ blocks, ...section }) => {
    const lines = blocks.map((block) => `\n   ${JSON.stringify(block)}`).join(',');
    return `\n  ${JSON.stringify(section).slice(0, -1)},"blocks":[${lines}]}`;
  });
  return `{"meta":${JSON.stringify(meta)},\n "sections":[${text.join(',')}\n ]}\n`;
}

function slugify(title: string): string {
  const ascii = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase();
  return ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^(the|an?)-/, '')
    .replace(/^-|-$/g, '');
}

function report({ meta, sections }: Book): void {
  const words = sections.reduce(
    (sum, section) => sum + section.blocks.reduce((n, block) => n + countWords(block), 0),
    0,
  );
  console.log(
    `${meta.title} by ${meta.author}: ${sections.length} sections, ${words} words → ${join(out, 'book.json')}`,
  );
  for (const section of sections) {
    console.log(
      `  ${section.kind.padEnd(10)} ${[section.label, section.title].filter(Boolean).join(' · ') || '–'} (${section.blocks.length})`,
    );
  }
  console.log('Left out:');
  for (const [reason, texts] of dropped) {
    console.log(`  ${reason}: ${texts.length}`);
    if (values.verbose && reason !== 'boilerplate') {
      for (const text of texts)
        console.log(`    ${JSON.stringify(text.replace(/\s+/g, ' ').slice(0, 160))}`);
    }
  }
}

function countWords(block: Block): number {
  if (block.type === 'break') return 0;
  if (block.type === 'quote')
    return block.blocks.reduce((sum, inner) => sum + countWords(inner), 0);
  const runs =
    block.type === 'verse'
      ? block.lines.map((line) => line.inlines)
      : block.type === 'table'
        ? block.rows.flat()
        : 'inlines' in block
          ? [block.inlines]
          : [];
  return runs.reduce(
    (sum, inlines) =>
      sum +
      inlines
        .map((run) => run.text)
        .join('')
        .split(/[\s—]+/)
        .filter(Boolean).length,
    0,
  );
}
