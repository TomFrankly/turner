/**
 * Makes the sample data of the filing cabinet from the notes in `packages/notes/fixtures/cabinet`, for local development.
 * The block's development server has the texts, at the addresses in the rows.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { estimateLength, markdownToBlocks, markdownToBook } from '@turner/notes';
import { readNotes } from './import/note-files.ts';

const folder = resolve(import.meta.dirname, '../../../../packages/notes/fixtures/cabinet');
const data = resolve(import.meta.dirname, '../data');

/** The texts of the sample notes, by the paths they are served at. */
export function sampleTexts(): Map<string, () => string> {
  return new Map(
    readNotes(folder).notes.map(({ title, name }) => [
      `notes/${name}.json`,
      () => JSON.stringify(markdownToBook(readFileSync(resolve(folder, name), 'utf8'), { title })),
    ]),
  );
}

function writeSamples(origin: string): void {
  const { tags, notes } = readNotes(folder);
  const idOf = new Map(tags.map(({ title }, i) => [title, `tag-${i + 1}`]));
  mkdirSync(data, { recursive: true });
  const write = (name: string, contents: object) =>
    writeFileSync(resolve(data, name), JSON.stringify({ type: 'worker', ...contents }, null, 1));
  write('worker_tags.json', {
    name: 'Tags',
    icon: '🗂️',
    schema: {
      title: { name: 'Title', type: 'title' },
      colour: { name: 'Colour', type: 'rich_text' },
    },
    rows: tags.map(({ title, color, icon }) => ({
      id: idOf.get(title),
      title,
      colour: color,
      icon,
    })),
  });
  write('worker_notes.json', {
    name: 'Notes',
    icon: '🗒️',
    schema: {
      title: { name: 'Title', type: 'title' },
      tags: { name: 'Tags', type: 'relation', targetFile: 'worker_tags.json' },
      date: { name: 'Date', type: 'date' },
      colour: { name: 'Colour', type: 'rich_text' },
      cover: { name: 'Cover', type: 'files' },
      book: { name: 'Book', type: 'files' },
    },
    rows: notes.map(({ title, tags, date, icon, name }, i) => {
      const blocks = markdownToBlocks(readFileSync(resolve(folder, name), 'utf8'));
      return {
        id: `note-${i + 1}`,
        title,
        tags: tags.map((tag) => ({ id: idOf.get(tag), table: 'block' })),
        ...(date && { date: { start: date } }),
        ...(icon && { icon }),
        book: [
          {
            type: 'external',
            name: `page-${String(i).padStart(16, '0')}-${estimateLength(blocks).proseWords}.json`,
            external: { url: `${origin}/notes/${name}.json` },
          },
        ],
      };
    }),
  });
}

if (import.meta.main ?? process.argv[1] === import.meta.filename)
  writeSamples('http://cabinet.localhost:5323');
