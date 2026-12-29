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
    const blocks = await readChildren(notion, parent, (added) => {
      if ((count += added) > maximumBlocks)
        throw new Error(`Page has more than ${maximumBlocks} blocks`);
    });
    const trees = blocks.map((block): BlockTree => ({ ...block, children: [] }));
    for (const tree of trees) {
      // What belongs to other pages is not even asked for.
      if (tree.has_children && belongsToPage(tree)) tree.children = await read(tree.id);
    }
    return trees;
  }
}

/** The blocks inside another, without what is inside them. */
export async function readChildren(
  notion: Client,
  parent: string,
  onCount: (count: number) => void = () => {},
): Promise<BlockObjectResponse[]> {
  const blocks: BlockObjectResponse[] = [];
  let cursor: string | undefined;
  do {
    const page = await notion.blocks.children.list({
      block_id: parent,
      page_size: 100,
      start_cursor: cursor,
    });
    // Without a type, the connection may know of the block but not read it.
    const known = page.results.filter((block) => 'type' in block) as BlockObjectResponse[];
    onCount(known.length);
    blocks.push(...known);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return blocks;
}
