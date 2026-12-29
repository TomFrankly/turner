/** Imports books into a Notion data source as pages. See `docs/NOTION.md`. */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Client } from '@notionhq/client';
import type { Book } from '@turner/core';
import { connect, endsAll, messageOf, openSource, Refusal } from './import/connection.ts';
import { batches, countBlocks, plural } from './import/content.ts';
import { checked, importBook, type Options, type Target } from './import/import-book.ts';
import { forecast, Pace } from './import/pace.ts';
import { identifier, missing } from './import/properties.ts';

const usage = `Usage: npm run import -- --data-source <id> [options] <book.json> ...

Writes each book into the row with its ${identifier}, or into a new one. Books that are there already are skipped, and
those that were interrupted are completed. The token of the connection is read from NOTION_API_TOKEN.

  --data-source <id>  the data source; the ID of a database with a single one will do
  --dry-run           only says what would be done; without NOTION_API_TOKEN, only how large the books are
  --covers <ids>      fills in Display: Cover for the books with these Gutenberg IDs, as in 541,11, and Spine for others
  --replace           overwrites pages that have other content
  --fast              does not wait. Only if no webhook hears of the pages, or Notion may pause it
  --help`;

export interface Settings extends Omit<Options, 'pace'> {
  /** Holds back what is written, for the sake of a webhook that hears of it. */
  pace?: Pace;
  dataSource?: string;
  log?: (line: string) => void;
}

/** Returns the number of books that could not be imported. */
export async function importBooks(
  notion: Client | undefined,
  files: readonly string[],
  { dataSource, log = console.log, pace, ...options }: Settings,
): Promise<number> {
  const books = files.map((file) => JSON.parse(readFileSync(file, 'utf8')) as Book);
  const target =
    notion && dataSource ? await openTarget(notion, dataSource, { log, ...options }) : undefined;
  const expected = pace && target && !options.dryRun && forecast(books.length);
  if (expected) log(expected);
  let failed = 0;
  for (const [i, book] of books.entries()) {
    const name = `${i + 1}/${books.length}  ${book.meta.title}`;
    try {
      log(
        `${name}: ${target ? await importBook(target, book, { ...options, pace: pace?.once() }) : sizeOf(book)}`,
      );
    } catch (error) {
      failed++;
      log(`${name}: FAILED, ${messageOf(error)}`);
      if (endsAll(error)) {
        log('Stopped, since the other books would fail for the same reason.');
        return failed + books.length - i - 1;
      }
    }
  }
  return failed;
}

function sizeOf(book: Book): string {
  const blocks = checked(book);
  return `${countBlocks(blocks)} blocks in ${plural(batches(blocks).length, 'request')}`;
}

async function openTarget(
  notion: Client,
  id: string,
  { log, covers }: { log: (line: string) => void } & Options,
): Promise<Target> {
  const { id: dataSource, schema } = await openSource(notion, id);
  const lacking = missing(schema);
  if (lacking.some((property) => property.startsWith(identifier)))
    throw new Refusal(`The data source needs a property “${identifier}” of the type Number`);
  if (covers && schema.Display?.type !== 'select') lacking.push('Display (select)');
  if (lacking.length > 0) log(`Not in the data source, and left out: ${lacking.join(', ')}`);
  return { notion, dataSource, schema };
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'data-source': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      covers: { type: 'string' },
      replace: { type: 'boolean', default: false },
      fast: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  const auth = process.env.NOTION_API_TOKEN;
  const isLocal = values['dry-run'] && !auth;
  if (values.help || positionals.length === 0 || (!isLocal && !values['data-source'])) {
    console.log(usage);
    process.exit(values.help ? 0 : 2);
  }
  if (!auth && !isLocal) {
    console.error('NOTION_API_TOKEN is not set.');
    process.exit(2);
  }
  const notion = auth ? connect(auth) : undefined;
  try {
    const failed = await importBooks(notion, positionals, {
      dataSource: values['data-source'],
      dryRun: values['dry-run'],
      replace: values.replace,
      pace: values.fast ? undefined : new Pace(console.log),
      covers: values.covers?.split(','),
    });
    if (failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error(messageOf(error));
    process.exitCode = 1;
  }
}
