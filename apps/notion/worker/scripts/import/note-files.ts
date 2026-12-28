import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BlockRequest } from '@turner/notes';
import { parse } from 'yaml';
import { messageOf, Refusal } from './connection.ts';
import { noteBlocks } from './note-blocks.ts';

export interface TagFile {
  title: string;
  /** An emoji. */
  icon?: string;
  /** As in CSS. */
  color?: string;
}

export interface NoteFile {
  /** Of the file. */
  name: string;
  title: string;
  tags: string[];
  /** `YYYY-MM-DD` */
  date?: string;
  /** An emoji. */
  icon?: string;
  blocks: BlockRequest[];
}

const known = <T extends object>(values: T): T =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

function textIn(values: Record<string, unknown>, name: string): string | undefined {
  const value = values[name];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' && typeof value !== 'number')
    throw new Refusal(`its ${name} is not text`);
  return String(value).trim() || undefined;
}

/** Reads `tags.json` and the notes beside it. Everything that is wrong with them is said at once. */
export function readNotes(directory: string): { tags: TagFile[]; notes: NoteFile[] } {
  const problems: string[] = [];
  const attempt = <T>(name: string, read: () => T): T[] => {
    try {
      return [read()];
    } catch (error) {
      problems.push(`${name}: ${messageOf(error)}`);
      return [];
    }
  };
  const tags = attempt('tags.json', () => readTags(join(directory, 'tags.json'))).flat();
  const titles = new Set(tags.map(({ title }) => title));
  if (titles.size < tags.length) problems.push('tags.json: two tags have the same title');

  const taken = new Map<string, string>();
  const names = readdirSync(directory).filter(
    (name) => name.endsWith('.md') && name !== 'README.md',
  );
  const notes = names.sort().flatMap((name) =>
    attempt(name, () => {
      const note = { name, ...readNote(readFileSync(join(directory, name), 'utf8')) };
      const strange = note.tags.filter((tag) => !titles.has(tag));
      if (strange.length > 0) throw new Refusal(`not in tags.json: ${strange.join(', ')}`);
      const key = `${note.title}\n${note.date ?? ''}`;
      if (taken.has(key)) throw new Refusal(`has the title and date of ${taken.get(key)}`);
      taken.set(key, name);
      return note;
    }),
  );
  if (problems.length > 0) throw new Refusal(problems.join('\n'));
  if (notes.length === 0) throw new Refusal(`No notes in ${directory}`);
  return { tags, notes };
}

function readTags(path: string): TagFile[] {
  const values: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(values)) throw new Refusal('it is not a list');
  return values.map((value: Record<string, unknown>) => {
    const title = textIn(value, 'title');
    if (!title) throw new Refusal('a tag has no title');
    return known({ title, icon: textIn(value, 'icon'), color: textIn(value, 'color') });
  });
}

export function readNote(source: string): Omit<NoteFile, 'name'> {
  const text = source.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const m = /^---\n(.*?)^---[ \t]*(?:\n|$)/ms.exec(text);
  if (m?.index !== 0) throw new Refusal('it does not begin with front matter');
  // Dates stay as they are written, which this schema sees to.
  const values = (parse(m[1]!, { schema: 'core' }) ?? {}) as Record<string, unknown>;
  const title = textIn(values, 'title');
  if (!title) throw new Refusal('it has no title');
  const date = textIn(values, 'date');
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))))
    throw new Refusal(`its date is not a day written as 2026-01-31: ${date}`);
  const tags = values.tags ?? [];
  if (!Array.isArray(tags)) throw new Refusal('its tags are not a list');
  const body = text.slice(m[0].length).trimStart();
  // Notion shows the title above the page.
  const [heading = ''] = body.split('\n', 1);
  const repeats = heading.replace(/^#\s+/, '').trim() === title && heading.startsWith('# ');
  return known({
    title,
    tags: [...new Set(tags.map((tag) => String(tag).trim()))],
    date,
    icon: textIn(values, 'icon'),
    blocks: noteBlocks(repeats ? body.slice(heading.length) : body),
  });
}
