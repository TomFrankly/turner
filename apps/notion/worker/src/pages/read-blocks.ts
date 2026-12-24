import type { BlockObjectResponse, Client } from '@notionhq/client';
import { belongsToPage } from './to-book.ts';

/** A block together with the blocks inside it. */
export type BlockTree = BlockObjectResponse & { children: BlockTree[] };

/** Beyond this a page is not a book but an archive; it also bounds the requests that one page can cause. */
const maximumBlocks = 20_000;

/**
 * Reads the body of a page. Requests run one after another, which keeps a page within Notion's rate limit of about three
 * a second; the client waits and retries when told to.
 */
export async function readBlocks(notion: Client, pageId: string): Promise<BlockTree[]> {
  let count = 0;
  return read(pageId);

  async function read(parent: string): Promise<BlockTree[]> {
    const trees: BlockTree[] = [];
    let cursor: string | undefined;
    do {
      const page = await notion.blocks.children.list({
        block_id: parent,
        page_size: 100,
        start_cursor: cursor,
      });
      for (const block of page.results) {
        // Without a type, the connection may know of the block but not read it.
        if (!('type' in block)) continue;
        if (++count > maximumBlocks) throw new Error(`Page has more than ${maximumBlocks} blocks`);
        trees.push({ ...block, children: [] });
      }
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    for (const tree of trees) {
      // What belongs to other pages is not even asked for.
      if (tree.has_children && belongsToPage(tree)) tree.children = await read(tree.id);
    }
    return trees;
  }
}
