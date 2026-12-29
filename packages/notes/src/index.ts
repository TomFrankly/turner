import type { Book, BookMeta } from '@turner/core';
import { Converter } from './convert.ts';
import { asBlock, canEdit } from './edit-text.ts';
import { inlinesOf, oneLine } from './inline.ts';
import { markdownDocument, type MarkdownOptions } from './markdown.ts';
import { bodyOf, richText, type NotionBlock, type NotionPage } from './notion.ts';
import { takeDivision } from './numbering.ts';
import { ENGLISH, type NoteOptions } from './options.ts';
import { metaFrom, readPage, type PropertyNames } from './properties.ts';
import { leadingTitle, makeSections, sameTitle } from './sections.ts';

export { bookToBlocks, type BlockRequest, type TextRequest } from './pack.ts';
export {
  applyEdits,
  commentsIn,
  Refused,
  editedPage,
  type EditCounts,
  type EditedPage,
  type NotionPen,
  type PageMarkdown,
} from './apply.ts';
export { isOwnContent } from './convert.ts';
export { estimateLength, type LengthEstimate } from './length.ts';
export { markdownToBlocks, readFrontMatter, type MarkdownOptions } from './markdown.ts';
export { propertyText, readPage, type PageDetails, type PropertyNames } from './properties.ts';
export { texToText } from './tex.ts';
export type { DropListener, DropReason, ImageSource, Labels, NoteOptions } from './options.ts';
export type { NotionBlock, NotionPage, NotionProperty, NotionRichText } from './notion.ts';

export interface PageOptions extends NoteOptions {
  /** Which page properties to read. */
  properties?: PropertyNames;
}

export interface NotionSource {
  /** For the title page. The text can do without it. */
  page?: NotionPage;
  /** The page's blocks, each with its nested blocks attached. */
  blocks: readonly NotionBlock[];
}

/** Makes a book of a Notion page. `overrides` takes precedence over what the page says of itself. */
export function notionToBook(
  source: NotionSource,
  overrides: Partial<BookMeta> = {},
  options: PageOptions = {},
): Book {
  const known = source.page ? pageMeta(source.page, options) : {};
  const book = makeBook(source.blocks, { ...known, ...defined(overrides) }, options);
  if (!options.editable) return book;
  const title = source.page && editableTitle(source.page, book.meta.language, options);
  return { ...book, writing: { ...(title && { title }) } };
}

/** Makes a book of Markdown: CommonMark, GitHub's additions, or Notion's own dialect. */
export function markdownToBook(
  markdown: string,
  overrides: Partial<BookMeta> = {},
  options: PageOptions & MarkdownOptions & { page?: NotionPage } = {},
): Book {
  const page = options.page ? pageMeta(options.page, options) : {};
  const { blocks, meta } = markdownDocument(markdown, options);
  return makeBook(blocks, { ...meta, ...page, ...defined(overrides) }, options);
}

/** The title of a page as readers can change it, if they can. */
function editableTitle(page: NotionPage, language: string, options: NoteOptions) {
  const property = Object.values(page.properties ?? {}).find(({ type }) => type === 'title');
  if (!property) return undefined;
  const { linkedPage } = { ...ENGLISH, ...options.labels };
  const reading = { language, atoms: true, ...(options.ownContentOnly && { linkedPage }) };
  const block = asBlock((property as { title?: unknown }).title);
  const inlines = inlinesOf(richText(bodyOf(block).rich_text), reading);
  return canEdit(block, inlines, reading) ? inlines : undefined;
}

function pageMeta(page: NotionPage, options: PageOptions): Partial<BookMeta> {
  const linkedPage = options.labels?.linkedPage ?? ENGLISH.linkedPage;
  return metaFrom(readPage(page, options.properties, options.ownContentOnly ? { linkedPage } : {}));
}

function makeBook(
  blocks: readonly NotionBlock[],
  known: Partial<BookMeta>,
  options: NoteOptions,
): Book {
  const labels = { ...ENGLISH, ...options.labels };
  const language = known.language ?? 'en';
  let items = new Converter({ ...options, labels, language }).page(blocks);
  // Many pages open by repeating their title, and a Markdown file often has it nowhere else.
  const opening = leadingTitle(items);
  const heading = opening && oneLine(opening.inlines);
  if (heading && (known.title === undefined || sameTitle(heading, known.title))) {
    items = items.slice(1);
  }
  const { title, author, ...rest } = known;
  const sections = makeSections(items, options.chapters ?? 'auto', options.editable);
  const division = takeDivision(sections);
  return {
    meta: {
      ...(division && { division }),
      ...rest,
      title: title ?? heading ?? labels.untitled,
      author: author ?? '',
      language,
    },
    sections,
  };
}

const defined = (meta: Partial<BookMeta>): Partial<BookMeta> =>
  Object.fromEntries(Object.entries(meta).filter(([, value]) => value !== undefined));
