import { createHash } from 'node:crypto';
import type { Client } from '@notionhq/client';
import { readBlocks } from './read-blocks.ts';
import { countWords, isEmpty, toBook } from './to-book.ts';

export type PublishResult =
  | 'published'
  /** The page's text is the same as when it was last published. */
  | 'unchanged'
  /** The page has no text; a book published earlier has been taken away. */
  | 'empty'
  /** Not a row of a data source that has the property. */
  | 'ignored';

/** Changing how pages become books means that every page must be published again. */
const converter = 2;

/** `page-<fingerprint of the text>-<words>.json`. `block/src/rows.ts` reads the number of words from it. */
const ours = /^page-[0-9a-f]{16}-\d+\.json$/;

/**
 * Attaches the text of a page to the page itself, as a file in one of its properties. That makes Notion the judge of who
 * may read it: whoever can open the row gets the file, and nobody else.
 */
export async function publishPage(
  notion: Client,
  pageId: string,
  property: string,
): Promise<PublishResult> {
  const page = await notion.pages.retrieve({ page_id: pageId });
  if (!('properties' in page) || page.in_trash) return 'ignored';
  const target = page.properties[property];
  if (page.parent.type !== 'data_source_id' || target?.type !== 'files') return 'ignored';

  const blocks = await readBlocks(notion, pageId);
  const title = Object.values(page.properties).find((property) => property.type === 'title');
  const book = toBook(blocks, title);
  const published = target.files.filter((file) => ours.test(file.name));
  const others = target.files.filter((file) => !ours.test(file.name));
  const write = (files: unknown[]) =>
    notion.pages.update({ page_id: pageId, properties: { [property]: { files } } } as Parameters<
      Client['pages']['update']
    >[0]);

  if (isEmpty(book)) {
    if (published.length) await write(others);
    return 'empty';
  }
  // The text, and not the page's last edited time, decides: attaching the file is itself an edit of the page.
  const fingerprint = createHash('sha256')
    .update(`${converter}${JSON.stringify(book.sections)}`)
    .digest('hex')
    .slice(0, 16);
  const name = `page-${fingerprint}-${countWords(blocks)}.json`;
  if (published.length === 1 && published[0]!.name === name) return 'unchanged';

  const type = 'application/json';
  const upload = await notion.fileUploads.create({
    mode: 'single_part',
    filename: name,
    content_type: type,
  });
  await notion.fileUploads.send({
    file_upload_id: upload.id,
    file: { filename: name, data: new Blob([JSON.stringify(book)], { type }) },
  });
  await write([...others, { type: 'file_upload', name, file_upload: { id: upload.id } }]);
  return 'published';
}
