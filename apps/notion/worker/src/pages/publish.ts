import { createHash } from 'node:crypto';
import type { Client } from '@notionhq/client';
import { copyImages, isBookImage } from './images.ts';
import { readBlocks } from './read-blocks.ts';
import { bookLength, isEmpty, toBook, uploadedImages } from './to-book.ts';
import { uploadFile } from './upload.ts';

export type PublishResult =
  | 'published'
  /** The page's text and images are the same as when it was last published. */
  | 'unchanged'
  /** The page has no text; a book published earlier has been taken away. */
  | 'empty'
  /** Not a row of a data source that has the property. */
  | 'ignored';

/** Changing how pages become books means that every page must be published again. */
const converter = 3;

/** `page-<fingerprint of the text>-<length in words>.json`. `block/src/rows.ts` reads the length from it. */
const isBook = (name: string) => /^page-[0-9a-f]{16}-\d+\.json$/.test(name);

/** Whether the Worker made the file. People may keep others in the same property, and links are never its own. */
const isOurs = ({ name, type }: { name: string; type?: string }) =>
  type !== 'external' && (isBook(name) || isBookImage(name));

/**
 * Attaches the text of a page to the page itself, as a file in one of its properties, and the page's images beside it. That makes Notion the judge of who
 * may read it: whoever can open the row gets the file, and nobody else.
 */
export async function publishPage(
  notion: Client,
  pageId: string,
  property: string,
): Promise<PublishResult> {
  const page = await read();
  if (!page) return 'ignored';

  const blocks = await readBlocks(notion, pageId);
  const present = page.files.filter(isOurs).map(({ name }) => name);
  const { images, uploads } = await copyImages(
    notion,
    uploadedImages(blocks),
    present,
    page.files.length - present.length,
  );
  const book = toBook(blocks, page.title, images);
  if (isEmpty(book)) {
    if (present.length) await write([]);
    return 'empty';
  }
  // The text, and not the page's last edited time, decides: attaching the file is itself an edit of the page. Images are
  // in the text by the names of their copies, which stay the same as long as the images do.
  const fingerprint = createHash('sha256')
    .update(`${converter}${JSON.stringify(book.sections)}`)
    .digest('hex')
    .slice(0, 16);
  const name = `page-${fingerprint}-${bookLength(blocks)}.json`;
  const wanted = [name, ...new Set(Array.from(images.values(), ({ src }) => src))];
  if (present.length === wanted.length && wanted.every((name) => present.includes(name)))
    return 'unchanged';

  if (!present.includes(name))
    uploads.set(name, await uploadFile(notion, name, JSON.stringify(book), 'application/json'));
  await write(wanted);
  return 'published';

  /** What the page is called and has in the property, if it is a row that has the property. */
  async function read() {
    const page = await notion.pages.retrieve({ page_id: pageId });
    if (!('properties' in page) || page.in_trash) return undefined;
    const target = page.properties[property];
    if (page.parent.type !== 'data_source_id' || target?.type !== 'files') return undefined;
    const title = Object.values(page.properties).find((property) => property.type === 'title');
    return { title, files: target.files };
  }

  /** Makes these the Worker's files on the page, from those just uploaded and those there already. */
  async function write(names: string[]) {
    // An update replaces the whole list, and reading the page took time in which people may have added files.
    const current = (await read())?.files;
    if (!current) return;
    const files = [
      ...current.filter((file) => !isOurs(file)),
      ...names.flatMap(
        (name) =>
          uploads.get(name) ?? current.find((file) => isOurs(file) && file.name === name) ?? [],
      ),
    ];
    await notion.pages.update({
      page_id: pageId,
      properties: { [property]: { files } },
    } as Parameters<Client['pages']['update']>[0]);
  }
}
