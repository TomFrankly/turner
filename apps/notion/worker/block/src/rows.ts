import type { NotionFilePropertyItem } from '@notionhq/custom-blocks';
import type { DataSourceQueryItem } from '@notionhq/custom-blocks/data-sources';
import type {
  NotionPageData,
  NotionPagePropertyValue,
  NotionPagePropertyWrites,
} from '@notionhq/custom-blocks/pages';
import type { ColumnMapping } from '@turner/library';
import type { RowFile } from './row-files.ts';

/** Which of `rowValues` says what about a book. */
export const columns: ColumnMapping = {
  id: 'id',
  title: 'title',
  author: 'author',
  year: 'year',
  date: 'date',
  pageCount: 'pages',
  wordCount: 'words',
  category: 'category',
  coverUrl: 'cover',
  icon: 'icon',
  color: 'colour',
  display: 'display',
  gutenbergId: 'gutenberg',
  url: 'url',
};

/** The title of a row that has none, or whose title cannot be seen. */
export const UNTITLED = 'Untitled';

/** The plain values of a row, by the property keys declared in the Worker. */
export function rowValues({ page, data }: DataSourceQueryItem): Record<string, unknown> {
  const value = (key: string) => plainValue(data.getPropertyByKey(key));
  return {
    id: page.target.pageId,
    title: value('title') ?? UNTITLED,
    author: value('author'),
    year: value('year'),
    date: value('date'),
    icon: data.icon,
    pages: value('pages'),
    category: value('category'),
    gutenberg: value('gutenberg'),
    colour: value('colour'),
    display: value('display'),
    url: data.url ?? undefined,
  };
}

/** `undefined` for a property that is empty, not mapped to a column, or hidden from the viewer. */
export function plainValue(property: NotionPagePropertyValue | null): string | number | undefined {
  if (!property || property.restricted) return undefined;
  switch (property.type) {
    case 'title':
      return (
        property.title
          .map((item) => item.plainText)
          .join('')
          .trim() || undefined
      );
    case 'rich_text':
      return (
        property.richText
          .map((item) => item.plainText)
          .join('')
          .trim() || undefined
      );
    case 'number':
      return property.number ?? undefined;
    case 'select':
      return property.select?.name;
    case 'date':
      return property.date?.start;
    default:
      return undefined;
  }
}

/** The IDs of the pages that a relation leads to, as far as Notion says: it leaves some out if there are very many. */
export function relatedPages(data: NotionPageData | undefined, key: string): string[] {
  const property = data?.getPropertyByKey(key);
  return property?.type === 'relation' && !property.restricted
    ? property.relation.map(({ id }) => id)
    : [];
}

/** The usable files of the Cover property and then the page's own cover. The first is the one to show. */
export function coverFiles(data: NotionPageData): RowFile[] {
  return [...files(data, 'cover'), data.cover].flatMap(
    (file) => (file && fileLocation(file)) ?? [],
  );
}

/** The text that the Worker attached to the page, and then the images it refers to by name; empty without a text. */
export function bookFiles(data: NotionPageData): RowFile[] {
  const attached = files(data, 'book');
  const text = attached.find((file) => wordsIn(file.name) !== undefined);
  if (!text) return [];
  const images = attached.filter((file) => file.type === 'file' && isImageName(file.name));
  return [text, ...images].flatMap((file) => fileLocation(file) ?? []);
}

const isImageName = (name: string | undefined): boolean => name?.startsWith('page-image-') ?? false;

/** The length in words that `src/pages/publish.ts` put in the name of a page's text; `undefined` for other files. */
export function wordsIn(name: string | undefined): number | undefined {
  const words = name?.match(/^page-[0-9a-f]+-(\d+)(?:-edited)?\.json$/)?.[1];
  return words === undefined ? undefined : Number(words);
}

/** What is in the property for readers' edits; `undefined` if the page has none that this reader can see. */
export function editsText(data: NotionPageData | undefined): string | undefined {
  const property = data?.getPropertyByKey('edits');
  if (property?.type !== 'rich_text' || property.restricted) return undefined;
  return property.richText.map((item) => item.plainText ?? '').join('');
}

/** A text as a value of that property, in the pieces that Notion takes. */
export function editsValue(text: string): NotionPagePropertyWrites[string] {
  const pieces = text.match(/[\s\S]{1,1999}(?![\udc00-\udfff])/g) ?? [];
  return {
    type: 'rich_text',
    richText: pieces.map((content) => ({ type: 'text', text: { content }, plainText: content })),
  };
}

/** The page's icon, if it is a picture. */
export function iconFiles({ icon }: NotionPageData): RowFile[] {
  if (icon?.type === 'custom_emoji')
    return icon.customEmoji.url ? [{ url: icon.customEmoji.url }] : [];
  return icon?.type === 'file' || icon?.type === 'external'
    ? [fileLocation(icon) ?? []].flat()
    : [];
}

function files(data: NotionPageData, key: string): NotionFilePropertyItem[] {
  const property = data.getPropertyByKey(key);
  return property?.type === 'files' && !property.restricted ? property.files : [];
}

type FileIcon = Extract<NonNullable<NotionPageData['icon']>, { type: 'file' | 'external' }>;

function fileLocation(
  file: NotionFilePropertyItem | NonNullable<NotionPageData['cover']> | FileIcon,
): RowFile | undefined {
  const name = 'name' in file ? file.name : undefined;
  if (file.type === 'external') return { url: file.external.url, name };
  if (file.type !== 'file') return undefined;
  const { url, expiryTime } = file.file;
  return expiryTime ? { url, name, expires: Date.parse(expiryTime) } : { url, name };
}
