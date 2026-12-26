/** Imports books into a Notion data source as pages. See `docs/NOTION.md`. */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { APIResponseError, Client } from '@notionhq/client';
import type { Book } from '@turner/core';
import { batches, countBlocks, plural } from './import/content.ts';
import { checked, importBook, Refusal, type Options, type Target } from './import/import-book.ts';
import { identifier, missing, type Schema } from './import/properties.ts';

const usage = `Usage: npm run import -- --data-source <id> [options] <book.json> ...

Writes each book into the row with its ${identifier}, or into a new one. Books that are there already are skipped, and
those that were interrupted are completed. The token of the connection is read from NOTION_API_TOKEN.

  --data-source <id>  the data source; the ID of a database with a single one will do
  --dry-run           only says what would be done; without NOTION_API_TOKEN, only how large the books are
  --covers <ids>      fills in Display: Cover for the books with these Gutenberg IDs, as in 541,11, and Spine for others
  --replace           overwrites pages that have other content
  --help`;

export interface Settings extends Options {
  dataSource?: string;
  log?: (line: string) => void;
}

/** Returns the number of books that could not be imported. */
export async function importBooks(
  notion: Client | undefined,
  files: readonly string[],
  { dataSource, log = console.log, ...options }: Settings,
): Promise<number> {
  const books = files.map((file) => JSON.parse(readFileSync(file, 'utf8')) as Book);
  const target =
    notion && dataSource ? await openTarget(notion, dataSource, { log, ...options }) : undefined;
  let failed = 0;
  for (const [i, book] of books.entries()) {
    const name = `${i + 1}/${books.length}  ${book.meta.title}`;
    try {
      log(`${name}: ${target ? await importBook(target, book, options) : sizeOf(book)}`);
    } catch (error) {
      failed++;
      log(`${name}: FAILED, ${error instanceof Error ? error.message : error}`);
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
  let source;
  try {
    source = await notion.dataSources.retrieve({ data_source_id: id });
  } catch (error) {
    if (!(error instanceof APIResponseError) || error.code !== 'object_not_found') throw error;
    const database = await notion.databases.retrieve({ database_id: id });
    const sources = 'data_sources' in database ? database.data_sources : [];
    if (sources.length !== 1)
      throw new Refusal(
        `This database has ${sources.length} data sources: ${sources.map((s) => `${s.name} ${s.id}`).join(', ')}`,
      );
    source = await notion.dataSources.retrieve({ data_source_id: sources[0]!.id });
  }
  const schema = source.properties as Schema;
  const lacking = missing(schema);
  if (lacking.some((property) => property.startsWith(identifier)))
    throw new Refusal(`The data source needs a property “${identifier}” of the type Number`);
  if (covers && schema.Display?.type !== 'select') lacking.push('Display (select)');
  if (lacking.length > 0) log(`Not in the data source, and left out: ${lacking.join(', ')}`);
  return { notion, dataSource: source.id, schema };
}

/** Whether a failure concerns the connection or the workspace, and not one book. */
const endsAll = (error: unknown): boolean =>
  error instanceof APIResponseError &&
  ['unauthorized', 'restricted_resource', 'rate_limited', 'service_overload'].includes(error.code);

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'data-source': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      covers: { type: 'string' },
      replace: { type: 'boolean', default: false },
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
  // Notion may ask for a longer pause than the client would wait by itself.
  const retry = { maxRetries: 8, maxRetryDelayMs: 10 * 60_000 };
  const notion = auth ? new Client({ auth, retry, timeoutMs: 120_000 }) : undefined;
  try {
    const failed = await importBooks(notion, positionals, {
      dataSource: values['data-source'],
      dryRun: values['dry-run'],
      replace: values.replace,
      covers: values.covers?.split(','),
    });
    if (failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
