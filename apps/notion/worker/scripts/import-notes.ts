/** Imports a directory of Markdown notes and their tags into two Notion data sources. See `docs/NOTION.md`. */
import { parseArgs } from 'node:util';
import type { Client } from '@notionhq/client';
import { connect, endsAll, messageOf, openSource, Refusal } from './import/connection.ts';
import {
  colourProperty,
  importNote,
  importTag,
  noteProperties,
  sizeOf,
  type Cabinet,
  type NoteOptions,
} from './import/import-note.ts';
import { readNotes } from './import/note-files.ts';
import { forecast, Pace } from './import/pace.ts';
import type { Schema } from './import/properties.ts';

const usage = `Usage: npm run import-notes -- --notes <id> --tags <id> [options] <directory>

Makes a page for each tag in <directory>/tags.json and for each <directory>/*.md. Pages that are there already are
skipped, and those that were interrupted are completed. The token of the connection is read from NOTION_API_TOKEN.

  --notes <id>  the data source of notes; the ID of a database with a single one will do
  --tags <id>   the data source of tags
  --dry-run     only says what would be done; without NOTION_API_TOKEN, only reads the files
  --replace     overwrites pages of notes that have other content
  --fast        does not wait. Only if no webhook hears of the pages, or Notion may pause it
  --help`;

export interface Settings extends Omit<NoteOptions, 'pace'> {
  /** Holds back what is written, for the sake of a webhook that hears of it. */
  pace?: Pace;
  notes?: string;
  tags?: string;
  log?: (line: string) => void;
}

/** Returns the number of tags and notes that could not be imported. */
export async function importNotes(
  notion: Client | undefined,
  directory: string,
  { notes: notesId, tags: tagsId, log = console.log, pace, ...options }: Settings,
): Promise<number> {
  const { tags, notes } = readNotes(directory);
  const cabinet =
    notion && notesId && tagsId ? await openCabinet(notion, notesId, tagsId, log) : undefined;
  const total = tags.length + notes.length;
  const expected = pace && cabinet && !options.dryRun && forecast(total);
  if (expected) log(expected);
  const tagIds = new Map<string, string>();
  const lost = new Set<string>();
  let at = 0;
  let failed = 0;

  /** Returns false if the others would fail for the same reason. */
  const attempt = async (name: string, act: () => Promise<string>): Promise<boolean> => {
    try {
      log(`${++at}/${total}  ${name}: ${await act()}`);
    } catch (error) {
      failed++;
      log(`${at}/${total}  ${name}: FAILED, ${messageOf(error)}`);
      if (!endsAll(error)) return true;
      log('Stopped, since the others would fail for the same reason.');
      failed += total - at;
      return false;
    }
    return true;
  };

  for (const tag of tags) {
    const goesOn = await attempt(`Tag ${tag.title}`, async () => {
      if (!cabinet) return 'to be a tag';
      lost.add(tag.title);
      const { id, done } = await importTag(cabinet, tag, { ...options, pace: pace?.once() });
      lost.delete(tag.title);
      if (id) tagIds.set(tag.title, id);
      return done;
    });
    if (!goesOn) return failed;
  }
  for (const note of notes) {
    const goesOn = await attempt(note.title, async () => {
      if (!cabinet) return `${sizeOf(note)}, ${note.tags.join(', ') || 'no tags'}`;
      const missing = note.tags.filter((tag) => lost.has(tag));
      if (missing.length > 0) throw new Refusal(`without the tag ${missing.join(', ')}`);
      return importNote(cabinet, note, tagIds, { ...options, pace: pace?.once() });
    });
    if (!goesOn) return failed;
  }
  return failed;
}

async function openCabinet(
  notion: Client,
  notesId: string,
  tagsId: string,
  log: (line: string) => void,
): Promise<Cabinet> {
  const notes = await openSource(notion, notesId);
  const tags = await openSource(notion, tagsId);
  const relation = notes.schema[noteProperties.tags] as
    (Schema[string] & { relation?: { data_source_id?: string } }) | undefined;
  if (relation?.type !== 'relation' || relation.relation?.data_source_id !== tags.id)
    throw new Refusal(
      `The notes need a property “${noteProperties.tags}”, a relation to the data source of tags`,
    );
  const lacking = [
    ...(notes.schema[noteProperties.date]?.type === 'date' ? [] : ['Date (date) of the notes']),
    ...(notes.schema[noteProperties.book]?.type === 'files' ? [] : ['Book (files) of the notes']),
    ...(tags.schema[colourProperty]?.type === 'rich_text' ? [] : ['Colour (text) of the tags']),
  ];
  if (lacking.length > 0) log(`Not there, and left out: ${lacking.join(', ')}`);
  return { notion, notes, tags };
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      notes: { type: 'string' },
      tags: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      replace: { type: 'boolean', default: false },
      fast: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  const auth = process.env.NOTION_API_TOKEN;
  const { notes, tags, replace, 'dry-run': dryRun } = values;
  const isLocal = dryRun && !auth;
  if (values.help || positionals.length !== 1 || (!isLocal && !(notes && tags))) {
    console.log(usage);
    process.exit(values.help ? 0 : 2);
  }
  if (!auth && !isLocal) {
    console.error('NOTION_API_TOKEN is not set.');
    process.exit(2);
  }
  try {
    const notion = auth ? connect(auth) : undefined;
    const failed = await importNotes(notion, positionals[0]!, {
      notes,
      tags,
      dryRun,
      replace,
      pace: values.fast ? undefined : new Pace(console.log),
    });
    if (failed > 0) process.exitCode = 1;
  } catch (error) {
    console.error(messageOf(error));
    process.exitCode = 1;
  }
}
