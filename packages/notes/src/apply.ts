import {
  copyId,
  fold,
  hasWords,
  isKindFirst,
  mentionKey,
  partId,
  pendingBatches,
  planEdits,
  resolveId,
  type BlockKind,
  type Book,
  type Change,
  type EditBatch,
  type EditLedger,
  type EditPlan,
  type Inline,
  type Insert,
  type Move,
  type RowInsert,
} from '@turner/core';
import {
  commentedBlocks,
  discussedBlocks,
  hasText,
  isWritten,
  replacements,
  type Replacement,
} from './anchors.ts';
import { isOwnContent, pictureKey } from './convert.ts';
import {
  asBlock,
  asRequest,
  canEdit,
  canEditCode,
  canRewrite,
  codeOf,
  original,
  piecesOf,
  says,
  takenFrom,
  writeCode,
  writeText,
  type Taken,
} from './edit-text.ts';
import { rawInlines, type Reading } from './inline.ts';
import {
  bareId,
  bodyOf,
  childrenOf,
  richText,
  type NotionBlock,
  type NotionFile,
  type NotionRichText,
} from './notion.ts';
import { ENGLISH } from './options.ts';
import { canRebuild, requestFor } from './rebuild.ts';

/** Thrown where Notion will not do what it is asked, however often. */
export class Refused extends Error {}

/** What is asked of Notion. Any other error than `Refused` ends the work, to be tried again. Every ID is one of the page's blocks, or of the page itself. */
export interface NotionPen {
  /** The block as it is now; `undefined` if it is gone or in the trash. */
  read(id: string): Promise<NotionBlock | undefined>;
  update(id: string, body: Record<string, unknown>): Promise<void>;
  /** @returns the IDs of the new blocks. `after`: `null` for the first place, left out for the last. */
  insert(
    parent: string,
    blocks: Record<string, unknown>[],
    after?: string | null,
  ): Promise<string[]>;
  trash(id: string): Promise<void>;
  /** The page as Markdown, or one of its blocks; `undefined` if Notion does not give it. */
  markdown?(id?: string): Promise<PageMarkdown | undefined>;
  /** Replaces text in the page's Markdown. */
  replace?(changes: Replacement[]): Promise<PageMarkdown>;
  /** The blocks inside another as they are now, each without what is inside it. */
  children?(id: string): Promise<NotionBlock[]>;
  /** The page's title as it is now, if it can be changed. */
  title?(): Promise<readonly NotionRichText[] | undefined>;
  rename?(title: Record<string, unknown>[]): Promise<void>;
}

export interface PageMarkdown {
  text: string;
  /** Blocks that are not in it, with what is inside them. */
  missing: readonly string[];
}

export interface EditedPage {
  id: string;
  blocks: readonly NotionBlock[];
  /** The first block that is in the book, before which a reader can put another. */
  first?: string;
  /** For each level of headings in the book, the type of block that they are. */
  headings?: Partial<Record<1 | 2 | 3, string>>;
}

export interface EditCounts {
  /** Blocks changed, added or put in the trash. */
  changed: number;
  /** Versions of a reader put beside a block that had been changed in Notion. */
  copied: number;
  /** Left as they are in Notion, because they were changed there, have others in them, or are of another kind. */
  kept: number;
  /** Texts written as a whole although there were comments on some of their words, which are gone. */
  uncommented: number;
}

/** No request may have more. */
const MOST_BLOCKS = 100;
const MOST_ITEMS = 100;

interface Found {
  block: NotionBlock;
  /** ID of the block or page around it. */
  parent: string;
}

/**
 * Carries out what readers did to a book on the page it is from. No text is replaced or removed that the reader had not
 * seen: each block is read again just before it is changed, and compared with what the reader had.
 * @param ledger is brought up to date, also when a request fails halfway
 */
export async function applyEdits(
  page: () => Promise<EditedPage>,
  batches: readonly EditBatch[],
  ledger: EditLedger,
  pen: NotionPen,
  /** As the book was made. */
  reading: Reading = { language: 'en', linkedPage: ENGLISH.linkedPage },
): Promise<EditCounts> {
  const counts: EditCounts = { changed: 0, copied: 0, kept: 0, uncommented: 0 };
  // Asked for once, and only if a text is to be changed.
  let markdown: Promise<PageMarkdown | undefined> | undefined;
  const comments = async () => (markdown ??= pen.markdown?.() ?? Promise.resolve(undefined));
  const byClient = new Map<string, EditBatch[]>();
  for (const batch of pendingBatches(batches, ledger))
    byClient.set(batch.client, [...(byClient.get(batch.client) ?? []), batch]);
  for (const [client, own] of byClient) {
    const plan = planEdits(
      own.flatMap(({ edits }) => edits),
      (id) => resolveId(ledger, client, id),
    );
    const since = own[0]!.at;
    const context = { client, since, ledger, pen, reading, comments };
    const run = new Run(await page(), plan, context);
    try {
      await run.all();
    } finally {
      counts.changed += run.counts.changed;
      counts.copied += run.counts.copied;
      counts.kept += run.counts.kept;
      counts.uncommented += run.counts.uncommented;
    }
    ledger.done[client] = own.at(-1)!.seq;
  }
  return counts;
}

interface Context {
  client: string;
  since: string;
  ledger: EditLedger;
  pen: NotionPen;
  reading: Reading;
  /** The page as Markdown before anything was changed. */
  comments: () => Promise<PageMarkdown | undefined>;
}

class Run {
  readonly counts: EditCounts = { changed: 0, copied: 0, kept: 0, uncommented: 0 };
  readonly #page: EditedPage;
  readonly #plan: EditPlan;
  readonly #context: Context;
  /** By the ID without hyphens. Whatever is not here is not on this page, and is not touched. */
  readonly #found = new Map<string, Found>();
  readonly #taken: Taken[] = [];

  constructor(page: EditedPage, plan: EditPlan, context: Context) {
    this.#page = page;
    this.#plan = plan;
    this.#context = context;
    this.#index(page.blocks, page.id);
    this.#collect();
  }

  #index(blocks: readonly NotionBlock[], parent: string): void {
    for (const block of blocks) {
      if (!block.id || !isOwnContent(block) || block.type === 'meeting_notes') continue;
      this.#found.set(bareId(block.id), { block, parent });
      this.#index(childrenOf(block), block.id);
    }
  }

  #find = (id: string | null): Found | undefined =>
    id === null ? undefined : this.#found.get(bareId(id));

  /** Notes what readers took out of its place, so that it can be recognised where they put it. */
  #collect(): void {
    const { texts, deletes } = this.#plan;
    for (const [id, { known, inlines }] of texts) {
      const from = this.#original(this.#find(id)?.block, known);
      if (from) this.#taken.push(...takenFrom(from, inlines));
    }
    for (const [id, { known }] of deletes) {
      const { block } = this.#find(id) ?? {};
      const from = block && this.#isText(block) ? this.#original(block, known) : undefined;
      if (from) this.#taken.push(...takenFrom(from, []));
    }
  }

  /** The block's text beside that of the reader, if it is one that the reader knows. */
  #original(block: NotionBlock | undefined, known: readonly Inline[][]) {
    const base = block && known.find((text) => says(block, [text], this.#context.reading));
    return base && original(block, base);
  }

  #isText(block: NotionBlock): boolean {
    const { reading } = this.#context;
    const words = rawInlines(richText(bodyOf(block).rich_text), { ...reading, atoms: true });
    return canEdit(block, words, reading);
  }

  async all(): Promise<void> {
    const { title, steps, texts, codes, captions, rows, cells, rowDeletes, ticks, kinds } =
      this.#plan;
    const left = new Map(kinds);
    for (const [id, kind] of kinds) {
      const { block } = this.#find(id) ?? {};
      if (!block || childrenOf(block).length > 0 || !isKindFirst(this.#plan, id)) continue;
      left.delete(id);
      await this.#convert(id, kind);
    }
    let inserts: Insert[] = [];
    for (const step of steps) {
      if (step.type === 'insert') {
        inserts.push(step);
        continue;
      }
      await this.#insert(inserts);
      inserts = [];
      await this.#move(step);
    }
    await this.#insert(inserts);
    for (const id of texts.keys()) await this.#writeOnce(id);
    for (const [id, change] of codes) await this.#writeCode(id, change);
    for (const [id, change] of captions) await this.#writeCaption(id, change);
    for (const row of rows) await this.#insertRow(row);
    for (const [id, changes] of cells) await this.#writeCells(id, changes);
    for (const [id, { known }] of rowDeletes) await this.#deleteRow(id, known);
    for (const id of ticks.keys()) await this.#tickOnce(id);
    // Whatever is inside a block comes before it.
    const depth = (id: string): number => {
      const found = this.#find(id);
      return found ? 1 + depth(found.parent) : 0;
    };
    const deletes = [...this.#plan.deletes].map(([id, how]) => ({ ...how, id: this.#now(id) }));
    deletes.sort((a, b) => depth(b.id) - depth(a.id));
    for (const { id, known, seen } of deletes) await this.#delete(id, known, seen);
    for (const [id, kind] of left) await this.#convert(this.#now(id), kind);
    if (title) await this.#rename(title);
  }

  /** The ID of a block that may have been made again in this run. */
  #now = (id: string): string => resolveId(this.#context.ledger, this.#context.client, id);

  async #fresh(id: string): Promise<NotionBlock | undefined> {
    const found = this.#find(this.#now(id));
    return found && this.#context.pen.read(found.block.id!);
  }

  /** What has been done before its turn, as something was to be moved. */
  readonly #done = new Set<string>();

  async #writeOnce(id: string): Promise<void> {
    const change = this.#plan.texts.get(id);
    if (!change || this.#done.has(`text ${id}`)) return;
    this.#done.add(`text ${id}`);
    await this.#write(this.#now(id), change);
  }

  async #tickOnce(id: string): Promise<void> {
    const checked = this.#plan.ticks.get(id);
    if (checked === undefined || this.#done.has(`tick ${id}`)) return;
    this.#done.add(`tick ${id}`);
    await this.#tick(this.#now(id), checked);
  }

  async #write(id: string, { known, inlines }: { known: Inline[][]; inlines: Inline[] }) {
    const { client, ledger, pen, comments } = this.#context;
    const found = this.#find(this.#now(id))?.block;
    // It will be wanted, unless the block says what it should already.
    if (found && this.#isText(found) && !sameRuns(this.#words(found), inlines))
      comments().catch(() => {});
    let block = await this.#fresh(id);
    // Notion refuses mentions of pages that the connection may not see.
    for (const withMentions of hasMention(inlines) ? [true, false] : [true]) {
      const from = block && this.#isText(block) ? this.#original(block, known) : undefined;
      if (!block || !from) break;
      if (sameRuns(this.#words(block), inlines)) return;
      const text = writeText(inlines, from, this.#taken, withMentions);
      if (text.length <= MOST_ITEMS && (await this.#rewrite(block, text))) return;
      block = await pen.read(block.id!);
    }
    // Notion's version stays, and the reader's is put after it.
    if (inlines.length === 0) {
      this.counts.kept++;
      return;
    }
    const type = TYPES_OF_TEXT.has(block?.type ?? '') ? block!.type! : 'paragraph';
    const copy = copyId(client, id);
    const made = this.#blocks(type, inlines, block && bodyOf(block).checked);
    const ids = await this.#put(made, block ? id : undefined, null);
    ledger.made[copy] = ids.at(-1)!;
    this.counts.copied++;
  }

  /** Puts the reader's version of part of a block after it, as a paragraph. */
  async #copy(name: string, inlines: Inline[], after: string | undefined): Promise<void> {
    if (inlines.length === 0) {
      this.counts.kept++;
      return;
    }
    const { client, ledger } = this.#context;
    const ids = await this.#put(this.#blocks('paragraph', inlines), after, null);
    ledger.made[copyId(client, name)] = ids.at(-1)!;
    this.counts.copied++;
  }

  /** Rich text for what a reader made of some that is part of a block, unless it was changed in Notion since. */
  #rewritten(
    items: unknown,
    { known, inlines }: Change,
    withMentions: boolean,
  ): Record<string, unknown>[] | undefined {
    const block = asBlock(items);
    const from = this.#isText(block) ? this.#original(block, known) : undefined;
    if (!from) return undefined;
    if (sameRuns(this.#words(block), inlines)) return asRequest(richText(items));
    const text = writeText(inlines, from, this.#taken, withMentions);
    return text.length <= MOST_ITEMS ? text : undefined;
  }

  async #countComments(...ids: string[]): Promise<void> {
    const commented = commentedBlocks((await this.#context.comments())?.text ?? '');
    if (ids.some((id) => commented.has(bareId(id)))) this.counts.uncommented++;
  }

  async #writeCode(id: string, change: CodeChange): Promise<void> {
    const { client, ledger, pen } = this.#context;
    const { known, text, language } = change;
    const block = await this.#fresh(id);
    const { rich_text, language: before } = (block && bodyOf(block)) || {};
    const items = richText(rich_text);
    const now = codeOf(items);
    if (block?.type === 'code' && canEditCode(items) && known.includes(now)) {
      const body = text === now ? {} : { rich_text: writeCode(items, text) };
      const all = language === undefined || language === before ? body : { ...body, language };
      if (Object.keys(all).length === 0) return;
      for (const code of all === body ? [body] : [all, body]) {
        if (Object.keys(code).length === 0) return;
        if (!(await this.#allowed(() => pen.update(block.id!, { code })))) continue;
        if (code.rich_text) await this.#countComments(block.id!);
        return;
      }
    }
    if (text === '') {
      this.counts.kept++;
      return;
    }
    const ids = await this.#put(
      codeBlocks(text, language),
      block ? this.#now(id) : undefined,
      null,
    );
    ledger.made[copyId(client, id)] = ids.at(-1)!;
    this.counts.copied++;
  }

  async #writeCaption(id: string, change: Change): Promise<void> {
    const block = await this.#fresh(id);
    if (block?.type === 'image' || block?.type === 'code') {
      const { caption: items } = bodyOf(block);
      for (const withMentions of hasMention(change.inlines) ? [true, false] : [true]) {
        const caption = this.#rewritten(items, change, withMentions);
        if (!caption) break;
        if (isSame(caption, asRequest(richText(items)))) return;
        const { pen } = this.#context;
        if (await this.#allowed(() => pen.update(block.id!, { [block.type!]: { caption } }))) {
          await this.#countComments(block.id!);
          return;
        }
      }
    }
    await this.#copy(partId(id, 'caption'), change.inlines, block ? this.#now(id) : undefined);
  }

  async #writeCells(id: string, changes: ReadonlyMap<number, Change>): Promise<void> {
    const row = await this.#fresh(id);
    const table = this.#find(this.#find(this.#now(id))?.parent ?? null)?.block;
    const cells = (row?.type === 'table_row' && bodyOf(row).cells) || [];
    const canWrite =
      table &&
      !bodyOf(table).merged_cells?.length &&
      cells.every((cell) => canRewrite(richText(cell)));
    const left = new Map(changes);
    if (canWrite)
      for (const withMentions of [true, false]) {
        const next = cells.map((cell) => asRequest(richText(cell)));
        const written: number[] = [];
        for (const [column, change] of changes) {
          const text = cells[column] && this.#rewritten(cells[column], change, withMentions);
          if (!text) continue;
          next[column] = text;
          written.push(column);
        }
        const isSaid = cells.every((cell, i) => isSame(next[i], asRequest(richText(cell))));
        // One request for all of them, which counts as one block.
        const isDone =
          isSaid ||
          (await this.#allowed(() =>
            this.#context.pen.update(row!.id!, { table_row: { cells: next } }),
          ));
        if (!isDone) continue;
        if (!isSaid) await this.#countComments(row!.id!, table.id!);
        for (const column of written) left.delete(column);
        break;
      }
    for (const [column, { inlines }] of left)
      await this.#copy(partId(id, column), inlines, table?.id);
  }

  async #insertRow({ id, table: tableId, after, cells }: RowInsert): Promise<void> {
    const { ledger } = this.#context;
    const table = await this.#fresh(tableId);
    const { table_width: width = 0, merged_cells: merged } = (table && bodyOf(table)) || {};
    if (table?.type !== 'table' || merged?.length || cells.length > width) {
      const words = cells.flatMap((cell, i) => (i > 0 ? [{ text: ' | ' }, ...cell] : cell));
      const isEmpty = cells.every((cell) => cell.length === 0);
      await this.#copy(id, isEmpty ? [] : words, table?.id);
      return;
    }
    const row = (plain: boolean) => ({
      type: 'table_row',
      table_row: {
        cells: Array.from({ length: width }, (_, i) =>
          (plain
            ? asWords(cells[i] ?? [])
            : writeText(cells[i] ?? [], undefined, this.#taken)
          ).slice(0, MOST_ITEMS),
        ),
      },
    });
    const before = after && this.#now(after);
    // Beside a row that is gone there is still the table.
    const isThere = before === null || this.#find(before)?.parent === table.id;
    const [made] = await this.#put(
      [{ block: row(false), plain: row(true) }],
      isThere ? before : undefined,
      table.id!,
    );
    ledger.made[id] = made!;
  }

  async #deleteRow(id: string, known: Inline[][][]): Promise<void> {
    const { pen, reading } = this.#context;
    const row = await this.#fresh(id);
    if (!row) return;
    const parent = this.#find(this.#now(id))!.parent;
    const table = this.#find(parent)?.block;
    const cells = (row.type === 'table_row' && bodyOf(row).cells) || [];
    const isKnown =
      cells.length > 0 &&
      cells.every((cell, i) => says(asBlock(cell), known[i] ?? [[]], reading)) &&
      !(table && bodyOf(table).merged_cells?.length);
    // A table without rows is none.
    const isLast = isKnown && ((await pen.children?.(parent)) ?? childrenOf(table!)).length < 2;
    if (!isKnown || isLast || !(await this.#allowed(() => pen.trash(row.id!)))) this.counts.kept++;
  }

  async #rename(change: Change): Promise<void> {
    const { pen } = this.#context;
    const inlines = change.inlines.map(({ break: lineBreak, ...run }) =>
      lineBreak ? { ...run, text: `${run.text} ` } : run,
    );
    for (const withMentions of hasMention(inlines) ? [true, false] : [true]) {
      const items = await pen.title?.();
      const title = items && this.#rewritten(items, { ...change, inlines }, withMentions);
      if (!title || !pen.rename) break;
      if (isSame(title, asRequest(items))) return;
      if (await this.#allowed(() => pen.rename!(title))) return;
    }
    this.counts.kept++;
  }

  /** The block and all that is in it, as they are now. */
  async #tree(id: string): Promise<NotionBlock | undefined> {
    const { pen } = this.#context;
    const inside = async (block: NotionBlock): Promise<NotionBlock> => {
      if (!block.has_children) return { ...block, children: [] };
      const children: NotionBlock[] = [];
      for (const child of (await pen.children?.(block.id!)) ?? [])
        children.push(await inside(child));
      return { ...block, children };
    };
    const block = await pen.read(id);
    return block && inside(block);
  }

  /**
   * Makes a list item, with all that is in it, again in another place, and puts the old one in the trash: Notion has no
   * request to move one. It stays where it is if anything would be lost.
   */
  async #move({ id: name, after: afterName, parent: parentName }: Move): Promise<void> {
    const { ledger, pen } = this.#context;
    const id = this.#now(name);
    const after = afterName && this.#now(afterName);
    const parent = parentName && this.#now(parentName);
    const found = this.#find(id);
    const isPlace = [after, parent].every((target) => target === null || this.#find(target));
    if (!isPlace) {
      this.counts.kept++;
      return;
    }
    if (!found) {
      this.#recognise(name, after, parent);
      return;
    }
    // Then the new blocks have the new words from the beginning, and can be recognised by them.
    const own = this.#within(found.block);
    for (const text of this.#plan.texts.keys())
      if (own.has(bareId(text))) await this.#writeOnce(text);
    for (const tick of this.#plan.ticks.keys())
      if (own.has(bareId(tick))) await this.#tickOnce(tick);

    const { around, before } = this.#place(after, parent);
    const old = await this.#tree(found.block.id!);
    const page = await pen.markdown?.();
    const isCommented = pen.markdown ? commentsIn(page, this.#page.blocks) : () => false;
    const canMove =
      old &&
      LIST_ITEMS.has(old.type ?? '') &&
      canRebuild(old, isCommented) &&
      ![around, before].some((target) => target && own.has(bareId(target)));
    if (!canMove) {
      this.counts.kept++;
      return;
    }
    const pairs = new Map<string, string>();
    const build = async (
      blocks: readonly NotionBlock[],
      around: string,
      before: string | null | undefined,
    ) => {
      for (let i = 0; i < blocks.length; i += MOST_BLOCKS) {
        const part = blocks.slice(i, i + MOST_BLOCKS);
        const requests = part.map((block) => requestFor(block)!);
        const there = this.#alreadyMade(requests, around, before);
        const made = there.length > 0 ? there : await pen.insert(around, requests, before);
        part.forEach((block, j) => pairs.set(block.id!, made[j]!));
        if (before !== undefined) before = made.at(-1)!;
      }
      for (const block of blocks) await build(childrenOf(block), pairs.get(block.id!)!, null);
    };
    /** Only what has just been made, and is still somewhere else. */
    const undo = async () => {
      const made = pairs.get(old.id!);
      if (made) await this.#ignored(() => pen.trash(made));
      this.counts.kept++;
    };
    try {
      await build([old], around, before);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return undo();
    }
    // Someone may have been writing in it.
    const now = await this.#tree(old.id!);
    if (now && !isSame(contentOf(now), contentOf(old))) return undo();
    for (const [from, to] of pairs) ledger.made[from] = to;
    try {
      if (now) await pen.trash(old.id!);
    } catch (error) {
      const left = await pen.read(old.id!).catch(() => old);
      if (left) for (const from of pairs.keys()) delete ledger.made[from];
      if (error instanceof Refused && left) return undo();
      if (!(error instanceof Refused)) throw error;
    }
    this.counts.changed++;
    const renamed = (block: NotionBlock): NotionBlock => ({
      ...block,
      id: pairs.get(block.id!)!,
      children: childrenOf(block).map(renamed),
    });
    this.#index([renamed(old)], around);
  }

  #within(block: NotionBlock): Set<string> {
    const ids = new Set<string>();
    const add = (all: readonly NotionBlock[]): void =>
      all.forEach((one) => {
        ids.add(bareId(one.id));
        add(childrenOf(one));
      });
    add([block]);
    return ids;
  }

  /** An item that is gone may have been moved by an earlier attempt that did not live to say so. */
  #recognise(name: string, after: string | null, parent: string | null): void {
    const { client, ledger, reading } = this.#context;
    const { around, before } = this.#place(after, parent);
    const siblings = this.#siblings(around);
    const at = before ? siblings.findIndex(({ id }) => id === before) + 1 : 0;
    const there = siblings[at];
    const change = this.#plan.texts.get(name);
    if (
      there?.id &&
      LIST_ITEMS.has(there.type ?? '') &&
      this.#isFree(there) &&
      (!change || says(there, [change.inlines], reading))
    )
      ledger.made[resolveId(ledger, client, name)] = there.id;
    else this.counts.kept++;
  }

  async #ignored(request: () => Promise<void>): Promise<void> {
    try {
      await request();
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  }

  /** @returns whether the block has the text now. If not, someone else may have changed it. */
  async #rewrite(block: NotionBlock, text: Record<string, unknown>[]): Promise<boolean> {
    const { pen, reading } = this.#context;
    const id = block.id!;
    const isAlone = await this.#isApart(id);
    const page = isAlone ? await pen.markdown?.(id) : await this.#context.comments();
    const commented = commentedBlocks(page?.text ?? '');
    const isCommented = commented.has(bareId(id));
    if (pen.replace && (isCommented || commented.has(true))) {
      // Other blocks may have been changed since.
      const now = await pen.markdown?.(isAlone ? id : undefined);
      const changes = now && replacements(now.text, block, text, !isAlone);
      if (changes?.length === 0) return true;
      if (changes) {
        let result: PageMarkdown | undefined;
        try {
          result = await pen.replace(changes);
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
        }
        const isDone = result && isWritten(result.text, id, text);
        const left = isDone ? undefined : await pen.read(id);
        if (isDone || (left && hasText(left, text))) {
          this.counts.changed++;
          return true;
        }
        if (!left || (!result && !says(left, [this.#words(block)], reading))) return false;
      }
    }
    // Better than to lose what the reader has written, or to have the text twice.
    const isDone = await this.#allowed(() =>
      pen.update(id, { [block.type!]: { rich_text: text } }),
    );
    if (isDone && isCommented) this.counts.uncommented++;
    return isDone;
  }

  /** Whether a block is missing from the page's Markdown, which has only so many. */
  async #isApart(id: string): Promise<boolean> {
    const missing = (await this.#context.comments())?.missing ?? [];
    if (missing.length === 0) return false;
    // No more than these are named.
    if (missing.length >= 100) return true;
    const ids = new Set(missing.map(bareId));
    for (let at: string | undefined = id; at; at = this.#find(at)?.parent)
      if (ids.has(bareId(at))) return true;
    return false;
  }

  #words = (block: NotionBlock): Inline[] =>
    rawInlines(richText(bodyOf(block).rich_text), { ...this.#context.reading, atoms: true });

  async #tick(id: string, checked: boolean): Promise<void> {
    const found = this.#find(id);
    const block = found && (await this.#context.pen.read(found.block.id!));
    if (block?.type !== 'to_do') {
      this.counts.kept++;
      return;
    }
    if (bodyOf(block).checked === checked) return;
    if (!(await this.#allowed(() => this.#context.pen.update(block.id!, { to_do: { checked } }))))
      this.counts.kept++;
  }

  /** Notion cannot change the type of a block, so another takes its place. */
  async #convert(id: string, kind: BlockKind): Promise<void> {
    const { ledger, pen, reading } = this.#context;
    const found = this.#find(id);
    const block = found && (await pen.read(found.block.id!));
    const type = this.#typeOf(kind);
    if (!block || block.type === type) return;
    if (block.has_children || !this.#isText(block) || !CONVERTIBLE.has(block.type!)) {
      this.counts.kept++;
      return;
    }
    const words = this.#words(block);
    const text = writeText(words, original(block, words));
    const { color } = bodyOf(block) as { color?: string };
    await this.#countComments(block.id!);
    const [next] = await this.#put(
      [
        {
          block: { type, [type]: { rich_text: text, ...(color && { color }), ...ticked(type) } },
          plain: { type, [type]: { rich_text: asWords(words), ...ticked(type) } },
        },
      ],
      id,
      null,
    );
    // From here on whatever is meant for the old block goes to the new one.
    ledger.made[id] = next!;
    try {
      const now = await pen.read(block.id!);
      // Someone may have been writing in it.
      if (now && !now.has_children && says(now, [words], reading))
        await this.#allowed(() => pen.trash(block.id!));
    } catch (error) {
      // The next attempt has to find the old block, to remove it, unless only the answer was lost.
      const left = await pen.read(block.id!).catch(() => block);
      if (left) delete ledger.made[id];
      throw error;
    }
  }

  async #delete(id: string, known: Inline[][], seen: string | undefined): Promise<void> {
    const { pen } = this.#context;
    const found = this.#find(id);
    const block = found && (await pen.read(found.block.id!));
    if (!block) return;
    if (!this.#canDelete(block, known, seen) || block.has_children) {
      this.counts.kept++;
      return;
    }
    if (!(await this.#allowed(() => pen.trash(block.id!)))) this.counts.kept++;
  }

  #canDelete(block: NotionBlock, known: Inline[][], seen: string | undefined): boolean {
    const { reading } = this.#context;
    const { rich_text, caption } = bodyOf(block);
    if (block.type === 'divider') return true;
    if (block.type === 'code')
      return known.some((text) => text.map(({ text }) => text).join('') === codeOf(rich_text));
    if (block.type === 'image')
      return (
        pictureKey(bodyOf(block) as NotionFile) === seen && says(asBlock(caption), known, reading)
      );
    return this.#isText(block) && says(block, known, reading);
  }

  /** @returns whether Notion did it */
  async #allowed(request: () => Promise<void>): Promise<boolean> {
    try {
      await request();
    } catch (error) {
      if (error instanceof Refused) return false;
      throw error;
    }
    this.counts.changed++;
    return true;
  }

  /** Adds the new blocks, those that follow each other at once. */
  async #insert(inserts: readonly Insert[]): Promise<void> {
    const { ledger } = this.#context;
    const waiting = [...inserts];
    while (waiting.length > 0) {
      // One that comes after another new block has to wait for that.
      const isNew = (id: string | null) => waiting.some((insert) => insert.id === id);
      const at = waiting.findIndex(({ after, parent }) => !isNew(after) && !isNew(parent));
      const chain = waiting.splice(Math.max(0, at), 1);
      for (let next: number; (next = waiting.findIndex((insert) => follows(insert, chain))) >= 0;) {
        // Another that is to be right after the same block comes between, and was made later.
        if (waiting.some((other, i) => i > next && follows(other, chain))) break;
        chain.push(...waiting.splice(next, 1));
      }
      const { after, parent } = chain[0]!;
      const blocks: Request[] = [];
      const lasts: number[] = [];
      for (const insert of chain) {
        if (hasWords(insert))
          blocks.push(...this.#blocks(this.#typeOf(insert.kind), insert.inlines, insert.checked));
        else if (insert.kind === 'code') blocks.push(...codeBlocks(insert.text, insert.language));
        else blocks.push({ block: DIVIDER, plain: DIVIDER });
        lasts.push(blocks.length - 1);
      }
      const resolved = (id: string | null) => id && resolveId(ledger, this.#context.client, id);
      await this.#put(blocks, resolved(after), resolved(parent), (ids) =>
        chain.forEach(({ id }, i) => {
          const made = ids[lasts[i]!];
          if (made) ledger.made[id] = made;
        }),
      );
    }
  }

  /**
   * @param after the block that they follow; `null` for the first place in `parent`, left out if it is not known
   * @param onMade is told of every block as soon as it exists
   */
  async #put(
    blocks: readonly Request[],
    after: string | null | undefined,
    parent: string | null,
    onMade: (ids: string[]) => void = () => {},
  ): Promise<string[]> {
    const { pen } = this.#context;
    let { around, before } = this.#place(after, parent);
    const ids: string[] = [];
    for (let i = 0; i < blocks.length; i += MOST_BLOCKS) {
      const part = blocks.slice(i, i + MOST_BLOCKS);
      const wanted = part.map(({ block }) => block);
      const there = this.#alreadyMade(wanted, around, before);
      const made = there.length > 0 ? there : await this.#added(around, part, before);
      ids.push(...made);
      onMade(ids);
      made.forEach((id, j) => this.#remember({ ...part[j]!.block, id }, around));
      if (before !== undefined) before = ids.at(-1)!;
      this.counts.changed += made.length - there.length;
    }
    return ids;
  }

  /** The words matter more than how they look, and that more than where they are. */
  async #added(
    around: string,
    blocks: readonly Request[],
    before?: string | null,
  ): Promise<string[]> {
    const { pen } = this.#context;
    const plain = blocks.map(({ plain }) => plain);
    const attempts = [
      () =>
        pen.insert(
          around,
          blocks.map(({ block }) => block),
          before,
        ),
      () => pen.insert(around, plain, before),
      () => pen.insert(this.#page.id, plain.map(asParagraph)),
    ];
    for (const attempt of attempts.slice(0, -1))
      try {
        return await attempt();
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
      }
    return attempts.at(-1)!();
  }

  #place(
    after: string | null | undefined,
    parent: string | null,
  ): { around: string; before?: string | null } {
    const previous = this.#find(after ?? null);
    if (previous) {
      const { block } = previous;
      // In the book, what is inside these comes after them, as if it were beside them.
      const isOpen = /^(?:paragraph|heading_\d|toggle)$/.test(block.type ?? '');
      return isOpen && childrenOf(block).length > 0
        ? { around: block.id!, before: null }
        : { around: previous.parent, before: block.id! };
    }
    const holder = this.#find(parent);
    if (holder) return { around: holder.block.id!, ...(after === null && { before: null }) };
    if (after !== null || parent !== null) return { around: this.#page.id };
    const first = this.#find(this.#page.first ?? null);
    if (!first) return { around: this.#page.id, before: this.#page.blocks.at(-1)?.id ?? null };
    const siblings = this.#siblings(first.parent);
    const index = siblings.findIndex(({ id }) => id === first.block.id);
    return { around: first.parent, before: siblings[index - 1]?.id ?? null };
  }

  #siblings(parent: string): readonly NotionBlock[] {
    const holder = this.#find(parent);
    return holder ? childrenOf(holder.block) : this.#page.blocks;
  }

  /** So that later edits of the same plan can be put after a new block, or into it. */
  #remember(block: Record<string, unknown> & { id: string }, parent: string): void {
    this.#found.set(bareId(block.id), { block: block as NotionBlock, parent });
  }

  /**
   * The IDs of these blocks if an earlier attempt added them and did not live to say so: they are in the same place, say
   * the same, are not known to be another's, and are no older than the edits.
   */
  #alreadyMade(
    blocks: readonly Record<string, unknown>[],
    around: string,
    before: string | null | undefined,
  ): string[] {
    const siblings = this.#siblings(around);
    const start =
      before === undefined
        ? siblings.length - blocks.length
        : siblings.findIndex(({ id }) => id === before) + 1;
    if (start < 0 || (before && start === 0)) return [];
    const ids = blocks.map((block, i) => {
      const there = siblings[start + i];
      if (!there?.id || there.type !== block.type || !this.#isFree(there)) return undefined;
      return signature(there) === signature(block as NotionBlock) ? there.id : undefined;
    });
    return ids.every((id) => id !== undefined) ? ids : [];
  }

  /** Whether a block is no older than the edits, and not known to be from another. */
  #isFree(block: NotionBlock & { created_time?: string }): boolean {
    const others = new Set(Object.values(this.#context.ledger.made).map(bareId));
    const since = Date.parse(this.#context.since) - CLOCK_ERROR;
    return !others.has(bareId(block.id)) && Date.parse(block.created_time ?? '') >= since;
  }

  #typeOf(kind: BlockKind): string {
    const level = /^heading([123])$/.exec(kind)?.[1];
    if (!level) return TYPES[kind as keyof typeof TYPES];
    return this.#page.headings?.[Number(level) as 1 | 2 | 3] ?? `heading_${level}`;
  }

  /** A block of a type for a text, or several if one cannot hold it. */
  #blocks(type: string, inlines: readonly Inline[], checked = false): Request[] {
    const text = writeText(inlines, undefined, this.#taken);
    const parts = inParts(text);
    const plain = inParts(asWords(inlines));
    const blockOf = (rich_text: Record<string, unknown>[]) => ({
      type,
      [type]: { rich_text, ...ticked(type, checked) },
    });
    return parts.map((part, i) => ({
      block: blockOf(part),
      plain: blockOf(plain.length === parts.length ? plain[i]! : withoutSolids(part)),
    }));
  }
}

/** What has to be known of a page before edits can be applied, from the book that it makes. */
export function editedPage(id: string, blocks: readonly NotionBlock[], book: Book): EditedPage {
  const types = new Map<string, string>();
  const index = (all: readonly NotionBlock[]): void =>
    all.forEach((block) => {
      if (block.id && block.type) types.set(block.id, block.type);
      index(childrenOf(block));
    });
  index(blocks);
  const [section] = book.sections;
  const [block] = section?.blocks ?? [];
  const first = section?.headingId ?? (block?.type === 'list' ? block.items[0]?.id : block?.id);
  const headings: Partial<Record<1 | 2 | 3, string>> = {};
  for (const { blocks } of book.sections)
    for (const found of blocks)
      if (found.type === 'heading') headings[found.level] ??= types.get(found.id ?? '');
  // The levels of a book begin at 1, and those of a page where its author likes.
  for (const level of [1, 2, 3] as const) {
    const above = Number(headings[(level - 1) as 1 | 2]?.at(-1));
    if (above) headings[level] ??= `heading_${Math.min(3, above + 1)}`;
  }
  return { id, blocks, ...(first && { first }), headings };
}

/** Notion gives times in whole minutes, and a reader's clock may be wrong. */
const CLOCK_ERROR = 5 * 60_000;

const TYPES = {
  paragraph: 'paragraph',
  bullet: 'bulleted_list_item',
  number: 'numbered_list_item',
  todo: 'to_do',
  quote: 'quote',
  callout: 'callout',
};
const TYPES_OF_TEXT = new Set([
  ...Object.values(TYPES),
  'heading_1',
  'heading_2',
  'heading_3',
  'heading_4',
]);
const CONVERTIBLE = TYPES_OF_TEXT;

const LIST_ITEMS = new Set(['bulleted_list_item', 'numbered_list_item', 'to_do']);

/** A block to be added. */
interface Request {
  block: Record<string, unknown>;
  /** What to do with if Notion refuses that: only the words. */
  plain: Record<string, unknown>;
}
type CodeChange = EditPlan['codes'] extends Map<string, infer T> ? T : never;

const DIVIDER = { type: 'divider', divider: {} };

const inParts = <T>(text: readonly T[]): T[][] => {
  const parts: T[][] = [];
  for (let i = 0; i === 0 || i < text.length; i += MOST_ITEMS)
    parts.push(text.slice(i, i + MOST_ITEMS));
  return parts;
};

function codeBlocks(text: string, language = 'plain text'): Request[] {
  return inParts(writeCode([], text)).map((rich_text) => ({
    block: { type: 'code', code: { rich_text, language } },
    plain: { type: 'code', code: { rich_text, language: 'plain text' } },
  }));
}

/** What a reader wrote as words and nothing else. */
const asWords = (inlines: readonly Inline[]): Record<string, unknown>[] =>
  writeText(
    inlines.map(({ text, break: lineBreak }) => ({ text, ...(lineBreak && { break: true }) })),
  );

const withoutSolids = (items: readonly NotionRichText[]): Record<string, unknown>[] =>
  items.map((item) => ({
    type: 'text',
    text: { content: item.text?.content ?? item.equation?.expression ?? '@' },
  }));

function asParagraph(block: Record<string, unknown>): Record<string, unknown> {
  const { rich_text, cells = [] } = bodyOf(block);
  const words = cells.flatMap((cell, i) =>
    i > 0 ? [{ type: 'text', text: { content: ' | ' } }, ...cell] : cell,
  );
  const items = richText(rich_text ?? words).slice(0, MOST_ITEMS);
  return { type: 'paragraph', paragraph: { rich_text: items } };
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const hasMention = (inlines: readonly Inline[]): boolean => inlines.some(({ mention }) => mention);

/** All that a block and those in it say and look like. */
const contentOf = (block: NotionBlock): unknown => [
  requestFor(block),
  childrenOf(block).map((child) => [child.id, contentOf(child)]),
];

/** What a block says, whether it was read or is to be written. */
function signature(block: NotionBlock): string {
  const { rich_text, cells = [], expression = '' } = bodyOf(block);
  const texts = rich_text ? [rich_text] : cells;
  const wordsOf = (items: unknown) =>
    richText(items)
      .flatMap(piecesOf)
      .map(({ text }) => text)
      .join('');
  return [expression, ...texts.map((items) => fold(wordsOf(items)).text)].join('\u0001');
}

const ticked = (type: string, checked = false) => (type === 'to_do' ? { checked } : {});

/** Whether an insert comes right after the last of the others. */
const follows = (insert: Insert, chain: readonly Insert[]): boolean =>
  insert.after === chain.at(-1)!.id && insert.parent === chain[0]!.parent;

/**
 * Whether a block has comments, or may have because the page's Markdown does not have it or does not say whose they are.
 */
export function commentsIn(
  page: PageMarkdown | undefined,
  blocks: readonly NotionBlock[],
): (id: string) => boolean {
  // No more than these are named.
  if (!page || page.missing.length >= 100) return () => true;
  const ids = discussedBlocks(page.text);
  if (ids.has(true)) return () => true;
  const missing = new Set(page.missing.map(bareId));
  const add = (all: readonly NotionBlock[], isMissing: boolean): void => {
    for (const block of all) {
      const isIt = isMissing || missing.has(bareId(block.id));
      if (isIt) ids.add(bareId(block.id));
      add(childrenOf(block), isIt);
    }
  };
  add(blocks, false);
  return (id) => ids.has(bareId(id));
}

/** Whether nothing at all is different, looks included. */
function sameRuns(a: readonly Inline[], b: readonly Inline[]): boolean {
  const units = (inlines: readonly Inline[]) =>
    inlines
      .flatMap(({ text, break: lineBreak, styles, ...run }) =>
        (run.mention ? [mentionKey(run as Inline)] : text.split(''))
          .concat(lineBreak ? ['\n'] : [])
          .map((unit) =>
            JSON.stringify([unit, [...(styles ?? [])].sort(), run.link, run.equation]),
          ),
      )
      .join();
  return units(a) === units(b);
}
