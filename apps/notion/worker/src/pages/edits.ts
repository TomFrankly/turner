import {
  APIErrorCode,
  isNotionClientError,
  type BlockObjectResponse,
  type Client,
} from '@notionhq/client';
import {
  applyEdits,
  editedPage,
  pendingBatches,
  readBatches,
  Refused,
  writeBatches,
} from '../generated/notes.ts';
import { readBlocks } from './read-blocks.ts';
import { toBook, type EditLedger } from './to-book.ts';

export interface EditBatch {
  client: string;
  seq: number;
}

/** The edits in the property where the block leaves them, and whatever else is written there. */
export const readEdits = (text: string) =>
  readBatches(text) as { batches: EditBatch[]; others: string[] };

export const isPending = (batches: EditBatch[], ledger: EditLedger): boolean =>
  (pendingBatches(batches, ledger) as EditBatch[]).length > 0;

/** @returns what is to be left in the property once the edits in the ledger have been published */
export function withoutDone(text: string, ledger: EditLedger): string {
  const { batches, others } = readEdits(text);
  const left = batches.filter(({ client, seq }) => seq > (ledger.done[client] ?? 0));
  return [...others, ...(left.length > 0 ? [writeBatches(left) as string] : [])].join('\n');
}

/** Beyond these the oldest are forgotten. Only a reader who was away for as long could notice. */
const mostClients = 200;
const mostBlocks = 2000;

/** Both of two ledgers, the newer entries last. */
export function mergeLedgers(a: EditLedger, b: EditLedger): EditLedger {
  const done = { ...a.done };
  for (const [client, seq] of Object.entries(b.done)) {
    const latest = Math.max(seq, done[client] ?? 0);
    delete done[client];
    done[client] = latest;
  }
  const last = <T>(record: Record<string, T>, most: number) =>
    Object.fromEntries(Object.entries(record).slice(-most));
  return { done: last(done, mostClients), made: last({ ...a.made, ...b.made }, mostBlocks) };
}

export const isEmptyLedger = ({ done, made }: EditLedger): boolean =>
  Object.keys(done).length + Object.keys(made).length === 0;

/**
 * Carries out edits on the blocks of the page. `ledger` says how far it came, also if it fails.
 * @param check is called right before anything is added, and throws if another run is at it
 */
export async function carryOut(
  notion: Client,
  pageId: string,
  batches: EditBatch[],
  ledger: EditLedger,
  check: () => Promise<void>,
): Promise<void> {
  const page = async () => {
    const blocks = await readBlocks(notion, pageId);
    return editedPage(pageId, blocks, toBook(blocks, undefined, undefined, true));
  };
  const pen = {
    async read(id: string) {
      try {
        const block = (await notion.blocks.retrieve({ block_id: id })) as BlockObjectResponse;
        return block.in_trash ? undefined : block;
      } catch (error) {
        if (isNotionClientError(error) && error.code === APIErrorCode.ObjectNotFound)
          return undefined;
        throw error;
      }
    },
    async update(id: string, body: object) {
      await refusable(notion.blocks.update({ block_id: id, ...body }));
    },
    async insert(parent: string, blocks: object[], after?: string | null) {
      const position =
        after === undefined
          ? { type: 'end' }
          : after === null
            ? { type: 'start' }
            : { type: 'after_block', after_block: { id: after } };
      await check();
      const { results } = await refusable(
        notion.blocks.children.append({
          block_id: parent,
          children: blocks,
          position,
        } as Parameters<Client['blocks']['children']['append']>[0]),
      );
      if (results.length < blocks.length) throw new Error('Notion did not name the new blocks');
      return results.slice(0, blocks.length).map(({ id }) => id);
    },
    async trash(id: string) {
      await refusable(notion.blocks.delete({ block_id: id }));
    },
    async markdown(id = pageId) {
      try {
        return pageMarkdown(
          await notion.pages.retrieveMarkdown({ page_id: id, markdown_version: 'v2' }),
        );
      } catch (error) {
        const isRefused =
          isFinal(error) ||
          (isNotionClientError(error) && error.code === APIErrorCode.RestrictedResource);
        if (!isRefused) throw error;
        // What a reader has written counts for more than comments that may be there.
        console.warn(`${pageId}: comments on words cannot be seen: ${(error as Error).message}`);
        return undefined;
      }
    },
    async replace(content_updates: { old_str: string; new_str: string }[]) {
      await check();
      return pageMarkdown(
        await refusable(
          notion.pages.updateMarkdown({
            page_id: pageId,
            markdown_version: 'v2',
            type: 'update_content',
            update_content: { content_updates },
          }),
        ),
      );
    },
  };
  const { changed, copied, kept, uncommented } = await applyEdits(page, batches, ledger, pen);
  console.log(
    `${pageId}: edits: ${changed} blocks changed, ${copied} versions added, ${kept} left, ${uncommented} without the comments on their words`,
  );
}

/** Trying again would not change an invalid request, or bring back a block that is gone. */
async function refusable<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    throw isFinal(error) ? new Refused(error.message) : error;
  }
}

const isFinal = (error: unknown): error is Error =>
  isNotionClientError(error) &&
  (error.code === APIErrorCode.ValidationError || error.code === APIErrorCode.ObjectNotFound);

const pageMarkdown = (page: { markdown: string; unknown_block_ids: string[] }) => ({
  text: page.markdown,
  missing: page.unknown_block_ids,
});
