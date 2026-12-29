import { createHash } from 'node:crypto';
import type { Client, PageObjectResponse } from '@notionhq/client';
import {
  carryOut,
  commentsOn,
  isEmptyLedger,
  isPending,
  mergeLedgers,
  readEdits,
  withoutDone,
} from './edits.ts';
import { Claim, sleep, Superseded } from './claim.ts';
import { copyImages, isBookImage } from './images.ts';
import { readBlocks, type BlockTree } from './read-blocks.ts';
import { bookLength, isEmpty, toBook, uploadedImages, type EditLedger } from './to-book.ts';
import { uploadFile } from './upload.ts';

export type PublishResult =
  | 'published'
  /** The page's text and images are the same as when it was last published. */
  | 'unchanged'
  /** The page has no text and cannot be written in; a book published earlier has been taken away. */
  | 'empty'
  /** Not a row of a data source that has the property. */
  | 'ignored';

/** Changing how pages become books means that every page must be published again. */
const converter = 5;

/**
 * `page-<fingerprint of the text>-<length in words>.json`, with `-edited` before the dot if readers have changed the page
 * through the book. `block/src/rows.ts` reads the length from it.
 */
const isBook = (name: string) => /^page-[0-9a-f]{16}-\d+(?:-edited)?\.json$/.test(name);
const isEdited = (name: string) => isBook(name) && name.endsWith('-edited.json');

/** Whether the Worker made the file. People may keep others in the same property, and links are never its own. */
const isOurs = ({ name, type }: { name: string; type?: string }) =>
  type !== 'external' && (isBook(name) || isBookImage(name));

export interface PublishProperties {
  /** Of type Files: where the book goes. */
  book: string;
  /** Of type Text: where the block leaves the edits of readers. A page without it can only be read. */
  edits?: string;
}

/** Runs in this process, by page, so that no two work on the same page. */
const running = new Map<string, Promise<unknown>>();

/**
 * Attaches the text of a page to the page itself, as a file in one of its properties, and the page's images beside it. That
 * makes Notion the judge of who may read it: whoever can open the row gets the file, and nobody else. Edits that readers
 * have left are carried out first.
 * @param ifEdited does nothing unless there are such edits
 * @param lookAgain after so many milliseconds, if there are none yet
 */
export function publishPage(
  notion: Client,
  pageId: string,
  properties: PublishProperties,
  { ifEdited = false, lookAgain = 0 } = {},
): Promise<PublishResult> {
  const before = running.get(pageId) ?? Promise.resolve();
  const run = before
    .catch(() => {})
    .then(() => publish(notion, pageId, properties, { ifEdited, lookAgain }));
  running.set(pageId, run);
  const end = () => running.get(pageId) === run && running.delete(pageId);
  run.then(end, end);
  return run;
}

async function publish(
  notion: Client,
  pageId: string,
  properties: PublishProperties,
  { ifEdited, lookAgain }: { ifEdited: boolean; lookAgain: number },
): Promise<PublishResult> {
  let ledger: EditLedger = { done: {}, made: {} };
  let failure: unknown;
  /** Whoever changes the blocks of a page, or its list of edits, must be the only one. */
  const claim = new Claim({
    read: async () => (await read())?.edits,
    write: writeEdits,
  });
  let isClaimed = false;
  /** The page as last read, and when that was asked for. */
  let latest: { page: Awaited<ReturnType<typeof ask>>; at: number } | undefined;
  /** By the name of the book, in which there is a fingerprint of them. */
  const ledgers = new Map<string, Promise<EditLedger>>();
  const ledgerOf = (file: PageFile): Promise<EditLedger> => {
    const known = ledgers.get(file.name) ?? ledgerIn(file);
    ledgers.set(file.name, known);
    return known;
  };
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      let page: Awaited<ReturnType<typeof ask>>;
      if (isClaimed && !claim.isHeld) {
        if (!(await claim.take())) return 'ignored';
        page = latest?.page;
      } else page = await read();
      if (!page) return 'ignored';
      let isEditable = page.edits !== undefined && !page.isLocked;
      let { batches } = readEdits(page.edits ?? '');
      if (ifEdited && failure === undefined && (batches.length === 0 || !isEditable)) {
        if (attempt > 0 || !isEditable || !lookAgain) return 'unchanged';
        await sleep(lookAgain);
        continue;
      }

      let former = page.files.find((file) => isOurs(file) && isEdited(file.name));
      if (isEditable && failure === undefined && batches.length > 0 && !claim.isHeld) {
        // Most probably they are to be carried out. The claim takes a while, in which what has been done can be fetched.
        isClaimed = true;
        const known = former && ledgerOf(former);
        known?.catch(() => {});
        if (!(await claim.take({ text: page.edits ?? '', at: latest!.at }))) return 'ignored';
        page = latest!.page;
        if (!page) return 'ignored';
        ({ batches } = readEdits(page.edits ?? ''));
        isEditable = page.edits !== undefined && !page.isLocked;
        former = page.files.find((file) => isOurs(file) && isEdited(file.name));
      }
      if (former) ledger = mergeLedgers(await ledgerOf(former), ledger);
      let blocks: Promise<BlockTree[]> | undefined;
      try {
        if (isEditable && failure === undefined && isPending(batches, ledger)) {
          await carryOut(notion, pageId, batches, ledger, async () => void (await claim.check()));
          blocks = readBlocks(notion, pageId);
          blocks.catch(() => {});
          // The title may be another now.
          page.title = (await read())?.title ?? page.title;
        }
      } catch (error) {
        if (error instanceof Superseded) continue;
        // What was done is published nevertheless, so that the next attempt goes on from there.
        failure = error;
      }

      const result = await attach(page, isEditable, former !== undefined, blocks);
      // Another run has published in the meantime, and may know of edits that this one does not.
      if (result === undefined) continue;
      if (claim.isLeft || page.edits) await clear();
      if (failure !== undefined) throw failure;
      return result;
    }
    throw failure ?? new Error('The page is being published by too many others');
  } finally {
    // Otherwise it runs out by itself.
    if (claim.isLeft) await clear().catch(() => {});
  }

  async function attach(
    page: NonNullable<Awaited<ReturnType<typeof ask>>>,
    isEditable: boolean,
    hadEdits: boolean,
    /** As they are after the edits, if there were any. */
    edited: Promise<BlockTree[]> | undefined,
  ): Promise<PublishResult | undefined> {
    const blocks = await (edited ?? readBlocks(notion, pageId));
    const present = page.files.filter(isOurs).map(({ name }) => name);
    const { images, uploads } = await copyImages(
      notion,
      uploadedImages(blocks),
      present,
      page.files.length - present.length,
    );
    const isCommented = isEditable ? await commentsOn(notion, pageId, blocks) : undefined;
    const book = toBook(blocks, page.title, images, isEditable, isCommented);
    const hasEdits = !isEmptyLedger(ledger);
    // One that can be written in is published without any text too.
    const isBlank = isEmpty(book) && !hasEdits;
    if (isBlank && !isEditable) return !present.length || (await write([])) ? 'empty' : undefined;
    // The text, and not the page's last edited time, decides: attaching the file is itself an edit of the page. Images are
    // in the text by the names of their copies, which stay the same as long as the images do.
    const hash = createHash('sha256').update(`${converter}${JSON.stringify(book.sections)}`);
    if (book.writing) hash.update(JSON.stringify(book.writing));
    if (hasEdits) {
      book.edits = ledger;
      hash.update(JSON.stringify(ledger));
    }
    const fingerprint = hash.digest('hex').slice(0, 16);
    const name = `page-${fingerprint}-${bookLength(blocks)}${hasEdits ? '-edited' : ''}.json`;
    const wanted = [name, ...new Set(Array.from(images.values(), ({ src }) => src))];
    if (present.length === wanted.length && wanted.every((name) => present.includes(name)))
      return 'unchanged';

    if (!present.includes(name))
      uploads.set(name, await uploadFile(notion, name, JSON.stringify(book), 'application/json'));
    return (await write(wanted)) ? 'published' : undefined;

    /**
     * Makes these the Worker's files on the page, from those just uploaded and those there already, and takes the edits
     * that are in the book out of the property.
     */
    async function write(names: string[]): Promise<boolean> {
      let isFresh = false;
      if (page.edits !== undefined && (hadEdits || hasEdits || isBlank)) {
        // The list of edits in the book must not go back to what it was before another run. On a new page, that may be
        // carrying out the first edits.
        isClaimed = true;
        if (!claim.isHeld) return false;
        try {
          isFresh = await claim.check();
        } catch (error) {
          if (error instanceof Superseded) return false;
          throw error;
        }
      }
      // An update replaces the whole list, and reading the page took time in which people may have added files.
      const now = isFresh ? latest!.page : await read();
      if (!now) return true;
      const { files: current, edits } = now;
      const booksIn = (files: { name: string; type?: string }[]) =>
        files.flatMap((file) => (isOurs(file) && isBook(file.name) ? file.name : [])).join();
      if (booksIn(current) !== booksIn(page.files)) return false;
      const files = [
        ...current.filter((file) => !isOurs(file)),
        ...names.flatMap(
          (name) =>
            uploads.get(name) ?? current.find((file) => isOurs(file) && file.name === name) ?? [],
        ),
      ];
      const left = edits === undefined ? undefined : remaining(edits);
      await update({
        [properties.book]: { files },
        ...(left !== edits && { [properties.edits!]: { rich_text: pieces(left!) } }),
      });
      page.edits = '';
      claim.isHeld = claim.isLeft = false;
      return true;
    }
  }

  async function read() {
    const at = Date.now();
    const page = await ask();
    latest = { page, at };
    return page;
  }

  /** What the page is called and has in the properties, if it is a row that has the one for the book. */
  async function ask() {
    const page = await notion.pages.retrieve({ page_id: pageId });
    if (!('properties' in page) || page.in_trash) return undefined;
    const target = page.properties[properties.book];
    if (page.parent.type !== 'data_source_id' || target?.type !== 'files') return undefined;
    const title = Object.values(page.properties).find((property) => property.type === 'title');
    const edits = properties.edits ? page.properties[properties.edits] : undefined;
    return {
      title,
      files: target.files,
      isLocked: page.is_locked === true,
      edits:
        edits?.type === 'rich_text'
          ? edits.rich_text.map(({ plain_text }) => plain_text).join('')
          : undefined,
    };
  }

  /** Takes the edits that are in the published book out of the property. The block may just have added others. */
  async function clear(): Promise<void> {
    const text = (await read())?.edits;
    if (text) {
      const left = remaining(text);
      if (left !== text) await writeEdits(left);
    }
    claim.isHeld = false;
    claim.isLeft = false;
  }

  /** What is to stay in the property once the edits in the ledger have been published. */
  function remaining(text: string): string {
    return claim.without(withoutDone(text, ledger));
  }

  async function writeEdits(text: string): Promise<void> {
    await update({ [properties.edits!]: { rich_text: pieces(text) } });
  }

  async function update(values: object): Promise<void> {
    await notion.pages.update({
      page_id: pageId,
      properties: values,
    } as Parameters<Client['pages']['update']>[0]);
  }
}

type PageFile = Extract<
  PageObjectResponse['properties'][string],
  { type: 'files' }
>['files'][number];

/** Fails rather than do without: edits that are in the page would be made again. */
async function ledgerIn(file: PageFile): Promise<EditLedger> {
  const url = 'file' in file ? file.file.url : '';
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`The published book could not be read (${response.status})`);
  const { edits } = (await response.json()) as { edits?: EditLedger };
  return edits ?? { done: {}, made: {} };
}

/** A text in the pieces in which the API takes it. */
const pieces = (text: string) =>
  (text.match(/[\s\S]{1,1999}(?![\udc00-\udfff])/g) ?? []).map((content) => ({
    type: 'text',
    text: { content },
  }));
