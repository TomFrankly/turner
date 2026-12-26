import { parse } from 'parse5';
import type { Book, BookMeta, SectionKind } from '@turner/core';
import type { CapitalsForItalics } from './capitals.ts';
import { descendants, textOf } from './dom.ts';
import type { DropListener } from './flow.ts';
import { readHtml } from './html.ts';
import { completeMeta, metaFromHeader, metaFromHtml } from './metadata.ts';
import { buildSections, titleAsPrinted } from './structure.ts';
import { Stylesheet } from './stylesheet.ts';
import { readText, splitBoilerplate } from './text.ts';

export type { DropListener, DropReason } from './flow.ts';
export { typographicInlines, typographicLines, typographicText } from '@turner/prose';

export interface ParseOptions {
  /** Headings of sections to leave out, as printed; case and punctuation are ignored. */
  dropSections?: string[];
  /** Section kinds by heading, for books whose headings mislead the parser. */
  sectionKinds?: Record<string, SectionKind>;
  /** Turns words in capitals into italics, for sources that use the one for the other. */
  capitalsForItalics?: CapitalsForItalics;
  /** Receives every piece of source text that does not appear in the book, with the reason. */
  onDrop?: DropListener;
}

/** Corrections kept with a book, as in `books/overrides/`. */
export interface BookOverrides extends Omit<ParseOptions, 'onDrop'> {
  meta?: Partial<BookMeta>;
}

export function parseGutenbergHtml(
  html: string,
  overrides?: Partial<BookMeta>,
  options: ParseOptions = {},
): Book {
  const document = parse(html);
  const css = [...descendants(document)]
    .filter((element) => element.tagName === 'style')
    .map(rawText)
    .join('\n');
  const found = metaFromHtml(document);
  const meta = completeMeta(found, overrides);
  const onDrop = options.onDrop ?? (() => {});
  const source = readHtml(document, new Stylesheet(css), onDrop);
  if (!overrides?.title) meta.title = titleAsPrinted(meta.title, source.flows);
  if (meta.subtitle && !overrides?.subtitle)
    meta.subtitle = titleAsPrinted(meta.subtitle, source.flows);
  return {
    meta,
    sections: buildSections(source, {
      ...options,
      ...meta,
      ...catalogued(found, overrides),
      onDrop,
    }),
  };
}

export function parseGutenbergText(
  text: string,
  overrides?: Partial<BookMeta>,
  options: ParseOptions = {},
): Book {
  const { header, body, footer } = splitBoilerplate(
    text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'),
  );
  const found = metaFromHeader(header);
  const meta = completeMeta(found, overrides);
  const onDrop = options.onDrop ?? (() => {});
  for (const part of [header, footer]) if (part.trim()) onDrop('boilerplate', part);
  const source = readText(body, onDrop);
  if (!overrides?.title) meta.title = titleAsPrinted(meta.title, source.flows);
  if (meta.subtitle && !overrides?.subtitle)
    meta.subtitle = titleAsPrinted(meta.subtitle, source.flows);
  return {
    meta,
    sections: buildSections(source, {
      ...options,
      ...meta,
      ...catalogued(found, overrides),
      onDrop,
    }),
  };
}

/** What the title page says, if the book is to have another title. */
const catalogued = ({ title, subtitle }: Partial<BookMeta>, overrides?: Partial<BookMeta>) =>
  overrides?.title && title ? { catalogued: [title, subtitle].filter(Boolean).join(' ') } : {};

/** `textOf` skips style sheets; here they are what is wanted. */
function rawText(element: Parameters<typeof textOf>[0]): string {
  return 'childNodes' in element ? element.childNodes.map(textOf).join('') : '';
}
