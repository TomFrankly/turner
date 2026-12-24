import type { BookMeta } from '@turner/core';
import { dateInWords, intlLocale } from './date.ts';
import { inlinesOf, isTemporary, oneLine } from './inline.ts';
import {
  richText,
  type NotionDate,
  type NotionFile,
  type NotionPage,
  type NotionProperty,
  type NotionUser,
} from './notion.ts';

/** Names of the properties to read. Without a name, one is looked for; `null` reads none. */
export interface PropertyNames {
  author?: string | null;
  date?: string | null;
  language?: string | null;
  subtitle?: string | null;
  category?: string | null;
}

export interface PageDetails {
  title?: string;
  subtitle?: string;
  author?: string;
  language?: string;
  category?: string;
  /** ISO 8601, from a date property, or else the day the page was made. */
  date?: string;
  /** Whether `date` is one that somebody gave the page. */
  dated: boolean;
  /** Address of the page's cover image. If `temporary`, it stops working within the hour. */
  cover?: { url: string; temporary: boolean };
  /** An emoji. Other icons are pictures and have no character. */
  icon?: string;
  id?: string;
  url?: string;
}

const CANDIDATES: Record<keyof PropertyNames, RegExp[]> = {
  author: [
    /^authors?$/i,
    /^(?:written )?by$/i,
    /^writers?$/i,
    /^owners?$/i,
    /^organi[sz]ers?$/i,
    /^created by$/i,
  ],
  date: [/^date$/i, /^(?:meeting|event|publication|publish(?:ed)?) ?(?:date|on|at)?$/i],
  language: [/^lang(?:uage)?$/i],
  subtitle: [/^subtitle$/i],
  category: [/^categor(?:y|ies)$/i, /^type$/i, /^(?:topic|subject|series)s?$/i, /^tags?$/i],
};

type Values = Record<string, unknown>;

const nameOf = (value: unknown): string =>
  typeof value === 'object' && value !== null && typeof (value as Values).name === 'string'
    ? ((value as Values).name as string).trim()
    : '';

/** A property as words: names joined with commas, dates as written. */
export function propertyText(
  property: NotionProperty | undefined,
  language = 'en',
  linkedPage?: string,
): string {
  const value: unknown = property && (property as Values)[property.type ?? ''];
  if (value === undefined || value === null) return '';
  switch (property!.type) {
    case 'title':
    case 'rich_text':
      return oneLine(
        inlinesOf(richText(value), { language, ...(linkedPage !== undefined && { linkedPage }) }),
      );
    case 'people':
    case 'multi_select':
      return Array.isArray(value) ? value.map(nameOf).filter(Boolean).join(', ') : '';
    case 'select':
    case 'status':
    case 'created_by':
    case 'last_edited_by':
      return nameOf(value);
    case 'date':
      return dateInWords(value as NotionDate, language);
    case 'formula': {
      // Formulas and rollups can bring in what other pages say.
      if (linkedPage !== undefined) return '';
      const formula = value as Values;
      return propertyText({ ...formula, type: formula.type as string }, language);
    }
    case 'rollup': {
      if (linkedPage !== undefined) return '';
      const items = (value as Values).array;
      if (!Array.isArray(items)) return propertyText(value as NotionProperty, language);
      const texts = items.map((item) => propertyText(item as NotionProperty, language));
      return [...new Set(texts.filter(Boolean))].join(', ');
    }
    default:
      return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  }
}

function dateOf(property: NotionProperty | undefined): string {
  const value: unknown = property && (property as Values)[property.type ?? ''];
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? value : '';
  if (typeof value !== 'object' || value === null) return '';
  if (property!.type === 'formula') return dateOf(value as NotionProperty);
  const start = (value as NotionDate).start;
  return typeof start === 'string' ? start : '';
}

/** "German", "Deutsch", "de" and "de-AT" all name a language. */
export function languageTag(text: string): string | undefined {
  const wanted = text.trim();
  if (wanted === '') return undefined;
  if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(wanted)) {
    const known = intlLocale(wanted);
    if (known !== 'en' || /^en\b/i.test(wanted)) return Intl.getCanonicalLocales(wanted)[0];
  }
  const same = (name: string | undefined): boolean =>
    name?.toLocaleLowerCase() === wanted.toLocaleLowerCase();
  const english = new Intl.DisplayNames('en', { type: 'language' });
  return LANGUAGES.find(
    (tag) =>
      same(english.of(tag)) || same(new Intl.DisplayNames(tag, { type: 'language' }).of(tag)),
  );
}

const LANGUAGES =
  'en de fr es it pt nl sv da nb nn no fi is pl cs sk sl hr sr bs bg ru uk be ro hu el tr et lv lt ga cy eu ca gl la eo sq mk ka hy he ar fa ur hi bn ta te th vi id ms sw af ja ko zh'.split(
    ' ',
  );

/** What a page says about itself, before any of it is chosen for a title page. */
export function readPage(
  page: NotionPage,
  names: PropertyNames = {},
  options: { linkedPage?: string } = {},
): PageDetails {
  const properties = Object.entries(page.properties ?? {});
  const find = (key: keyof PropertyNames): NotionProperty | undefined => {
    const name = names[key];
    if (name === null) return undefined;
    if (name !== undefined) return properties.find(([own]) => own === name)?.[1];
    for (const pattern of CANDIDATES[key]) {
      const found = properties.find(([own]) => pattern.test(own.trim()));
      if (found) return found[1];
    }
    return undefined;
  };

  const language = languageTag(propertyText(find('language'), 'en', options.linkedPage));
  const read = (property: NotionProperty | undefined): string =>
    propertyText(property, language ?? 'en', options.linkedPage);
  const titleProperty = properties.find(([, property]) => property?.type === 'title')?.[1];
  const title = read(titleProperty);
  const author = read(find('author')) || (names.author === null ? '' : personName(page.created_by));
  const subtitle = read(find('subtitle'));
  const category = read(find('category'));
  const given = dateOf(find('date'));
  const date = given || (names.date === null ? '' : (page.created_time ?? ''));
  const coverUrl = urlOf(page.cover);
  const icon = page.icon?.emoji;

  return {
    ...(title && { title }),
    ...(subtitle && { subtitle }),
    ...(author && { author }),
    ...(language && { language }),
    ...(category && { category }),
    ...(date && { date }),
    dated: given !== '',
    ...(coverUrl && {
      cover: { url: coverUrl, temporary: page.cover?.type === 'file' || isTemporary(coverUrl) },
    }),
    ...(icon && { icon }),
    ...(page.id && { id: page.id }),
    ...(page.url && { url: page.url }),
  };
}

const urlOf = (file: NotionFile | null | undefined): string | undefined =>
  file?.external?.url ?? file?.file?.url;

/** Pages made by an integration have a bot for a creator, which is no author. */
const personName = (user: NotionUser | undefined): string =>
  user?.type === 'bot' ? '' : nameOf(user);

/** The title page. A date that somebody gave the page stands in for a subtitle. */
export function metaFrom(details: PageDetails): Partial<BookMeta> {
  const { title, author, language, date, dated, id, url } = details;
  const subtitle =
    details.subtitle ??
    (dated && date ? dateInWords({ start: date.slice(0, 10) }, language ?? 'en') : '');
  const year = Number(date?.slice(0, 4));
  return {
    ...(title && { title }),
    ...(subtitle && { subtitle }),
    ...(author && { author }),
    ...(language && { language }),
    ...(year > 0 && { year }),
    ...((id || url) && { source: { name: 'Notion', ...(id && { id }), ...(url && { url }) } }),
  };
}
