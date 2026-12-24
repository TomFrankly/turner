import type { BookMeta } from '@turner/core';
import { typographicText } from './typography.ts';
import { attribute, find, isElement, descendants, squash, textOf, type Node } from './dom.ts';

const LANGUAGES: Record<string, string> = {
  english: 'en',
  french: 'fr',
  german: 'de',
  spanish: 'es',
  italian: 'it',
  portuguese: 'pt',
  dutch: 'nl',
  latin: 'la',
  finnish: 'fi',
  swedish: 'sv',
  danish: 'da',
  norwegian: 'no',
  polish: 'pl',
  hungarian: 'hu',
  greek: 'el',
  esperanto: 'eo',
  catalan: 'ca',
  russian: 'ru',
};

/** "Wharton, Edith, 1862-1937" → "Edith Wharton". */
function naturalName(catalogued: string): string {
  const parts = catalogued
    .replace(/\([^)]*\)/g, '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !/\d/.test(part));
  const [surname = '', given = '', ...suffixes] = parts;
  return [given, surname, ...suffixes].filter(Boolean).join(' ');
}

/** Reads the "Title: …", "Author: …" block that opens every Gutenberg file. */
export function metaFromHeader(header: string): Partial<BookMeta> {
  const field = (name: string): string | undefined => {
    const match = new RegExp(
      `^[ \\t]*${name}[ \\t]*:[ \\t]*(.+(?:\\n[ \\t]{2,}(?![\\w ]+:).+)*)`,
      'im',
    ).exec(header);
    return match ? squash(match[1]!) : undefined;
  };
  const id = /\[(?:eBook|EBook|Etext) #(\d+)\]/.exec(header)?.[1];
  const language = field('Language')?.split(/[;,]/)[0]?.toLowerCase();
  // "Original publication: New York: D. Appleton and Company, 1920"
  const publication = field('Original publication');
  const year = publication && /\b(1[4-9]\d\d|20\d\d)\b/.exec(publication)?.[1];
  const publisher = publication && /:\s*([^:,\d][^:\d]*?),\s*(?:c|©)?\d{4}/.exec(publication)?.[1];
  const fullTitle = field('Title');
  const [title, subtitle] = splitTitle(fullTitle);
  return {
    ...(title && { title }),
    ...(subtitle && { subtitle }),
    ...(field('Author') && { author: field('Author') }),
    ...(language && LANGUAGES[language] && { language: LANGUAGES[language] }),
    ...(year && { year: Number(year) }),
    ...(publisher && { publisher }),
    ...(id && { source: gutenbergSource(id) }),
  };
}

/** "Frankenstein; or, The Modern Prometheus" and "Walden: Life in the Woods". */
function splitTitle(full: string | undefined): [string?, string?] {
  if (!full) return [];
  const match = /^(.+?)\s*(?:[;:,]\s*(?=or,?\s)|[;:]\s+)(.+)$/i.exec(full);
  if (!match) return [full];
  const subtitle = match[2]!;
  return [match[1]!, subtitle.charAt(0).toUpperCase() + subtitle.slice(1)];
}

function gutenbergSource(id: string): BookMeta['source'] {
  return { name: 'gutenberg.org', id, url: `https://www.gutenberg.org/ebooks/${id}` };
}

export function metaFromHtml(document: Node): Partial<BookMeta> {
  const named = (name: string) => {
    const element = find(
      document,
      (el) => el.tagName === 'meta' && attribute(el, 'name').toLowerCase() === name,
    );
    return element && squash(attribute(element, 'content'));
  };
  const header = find(
    document,
    (el) => attribute(el, 'id') === 'pg-header' || attribute(el, 'id') === 'pg-machine-header',
  );
  const html = find(document, (el) => el.tagName === 'html');
  // Paragraphs become lines, so that each field starts one.
  const lines = header
    ? [...descendants(header)]
        .filter((el) => el.tagName === 'p')
        .map(fieldText)
        .join('\n')
    : textOf(document).slice(0, 6000);

  const [title, subtitle] = splitTitle(named('dc.title'));
  const creator = named('dc.creator');
  const link = find(
    document,
    (el) => el.tagName === 'link' && attribute(el, 'rel') === 'dcterms.isFormatOf',
  );
  const id = link && /ebooks\/(\d+)/.exec(attribute(link, 'href'))?.[1];
  const language = named('dc.language') ?? (html && attribute(html, 'lang'));
  return {
    ...(title && { title }),
    ...(subtitle && { subtitle }),
    ...(creator && { author: naturalName(creator) }),
    ...(language && { language }),
    ...(id && { source: gutenbergSource(id) }),
    ...metaFromHeader(lines),
  };
}

function fieldText(paragraph: Node): string {
  const lines: string[] = [''];
  const visit = (node: Node) => {
    if (isElement(node) && node.tagName === 'br') lines.push('');
    else if ('value' in node) lines[lines.length - 1] += node.value;
    else if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(paragraph);
  return lines.map(squash).join('\n');
}

export function completeMeta(
  found: Partial<BookMeta>,
  overrides: Partial<BookMeta> = {},
): BookMeta {
  const meta: BookMeta = {
    title: 'Untitled',
    author: 'Anonymous',
    language: 'en',
    ...found,
    ...overrides,
  };
  meta.title = typographicText(meta.title);
  if (meta.subtitle) meta.subtitle = typographicText(meta.subtitle);
  return meta;
}
