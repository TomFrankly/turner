import type { PageObjectResponse } from '@notionhq/client';
import type { Book } from '@turner/core';

export type Schema = Record<string, { name: string; type: string }>;
export type Values = Record<string, unknown>;
type PropertyValue = PageObjectResponse['properties'][string];

/** The property that tells which row belongs to which book. */
export const identifier = 'Gutenberg ID';

/** What the importer can fill in, by the names and types in `docs/NOTION.md`. */
const TYPES: Record<string, string> = {
  Author: 'rich_text',
  Year: 'number',
  [identifier]: 'number',
};

const text = (content: string) => [{ type: 'text', text: { content } }];

function valueOf(type: string, value: string | number): unknown {
  return { [type]: type === 'number' ? value : text(String(value)) };
}

/** Properties of the table that are missing, or of another type, with the type they should have. */
export function missing(schema: Schema): string[] {
  return Object.entries({ ...TYPES, Book: 'files' })
    .filter(([name, type]) => schema[name]?.type !== type)
    .map(([name, type]) => `${name} (${type === 'rich_text' ? 'text' : type})`);
}

export function bookValues(book: Book, schema: Schema, covers?: readonly string[]): Values {
  const { title, author, year, source } = book.meta;
  const known: Record<string, string | number | undefined> = {
    Author: author,
    Year: year,
    [identifier]: Number(source?.id),
  };
  const values: Values = { [titleOf(schema)]: { title: text(title) } };
  for (const [name, value] of Object.entries(known)) {
    const type = TYPES[name]!;
    if (value !== undefined && value !== '' && schema[name]?.type === type)
      values[name] = valueOf(type, value);
  }
  if (covers && schema.Display?.type === 'select')
    values.Display = { select: { name: covers.includes(source?.id ?? '') ? 'Cover' : 'Spine' } };
  return values;
}

export const titleOf = (schema: Schema): string =>
  Object.entries(schema).find(([, { type }]) => type === 'title')![0];

/** Those of the values whose properties the row leaves empty. */
export const onlyEmpty = (values: Values, row: Record<string, PropertyValue>): Values =>
  Object.fromEntries(Object.entries(values).filter(([name]) => isEmpty(row[name])));

function isEmpty(property: PropertyValue | undefined): boolean {
  if (!property) return false;
  const value = (property as unknown as Values)[property.type];
  return value === null || (Array.isArray(value) && value.length === 0);
}
