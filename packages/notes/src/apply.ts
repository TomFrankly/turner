import {
  copyId,
  fold,
  hasWords,
  flatText,
  pendingBatches,
  planEdits,
  resolveId,
  type Book,
  type EditBatch,
  type EditLedger,
  type EditPlan,
  type Inline,
  type Insert,
  type BlockKind,
} from '@turner/core';
import { commentedBlocks, hasText, isWritten, replacements, type Replacement } from './anchors.ts';
import { isOwnContent } from './convert.ts';
import { canEdit, original, says, takenFrom, writeText, type Taken } from './edit-text.ts';
import { rawInlines, type Reading } from './inline.ts';
import { ENGLISH } from './options.ts';
import { bareId, bodyOf, childrenOf, richText, type NotionBlock } from './notion.ts';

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
      const from = this.#original(this.#find(id)?.block, known);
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
    await this.#insert();
    for (const [id, change] of this.#plan.texts) await this.#write(id, change);
    for (const [id, checked] of this.#plan.ticks) await this.#tick(id, checked);
    for (const [id, kind] of this.#plan.kinds) await this.#convert(id, kind);
    // Whatever is inside a block comes before it.
    const depth = (id: string): number => {
      const found = this.#find(id);
      return found ? 1 + depth(found.parent) : 0;
    };
    const deletes = [...this.#plan.deletes].sort(([a], [b]) => depth(b) - depth(a));
    for (const [id, { known }] of deletes) await this.#delete(id, known);
  }

  async #write(id: string, { known, inlines }: { known: Inline[][]; inlines: Inline[] }) {
    const { client, ledger, pen } = this.#context;
    const found = this.#find(id);
    const block = found && (await pen.read(found.block.id!));
    const from = block && this.#isText(block) ? this.#original(block, known) : undefined;
    if (block && from) {
      if (sameRuns(this.#words(block), inlines)) return;
      const text = writeText(inlines, from, this.#taken);
      if (text.length <= MOST_ITEMS) {
        if (await this.#rewrite(block, text)) return;
      }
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
    const [next] = await this.#put(
      [{ type, [type]: { rich_text: text, ...(color && { color }), ...ticked(type, false) } }],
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

  async #delete(id: string, known: Inline[][]): Promise<void> {
    const { pen, reading } = this.#context;
    const found = this.#find(id);
    const block = found && (await pen.read(found.block.id!));
    if (!block) return;
    const isKnown =
      block.type === 'divider' || (this.#isText(block) && says(block, known, reading));
    if (!isKnown || block.has_children) {
      this.counts.kept++;
      return;
    }
    if (!(await this.#allowed(() => pen.trash(block.id!)))) this.counts.kept++;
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
  async #insert(): Promise<void> {
    const { ledger } = this.#context;
    const waiting = this.#plan.steps.flatMap((step) =>
      step.type === 'insert' && hasWords(step) ? [step] : [],
    );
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
      const blocks: Record<string, unknown>[] = [];
      const lasts: number[] = [];
      for (const { kind, inlines, checked } of chain) {
        blocks.push(...this.#blocks(this.#typeOf(kind), inlines, checked));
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
    blocks: Record<string, unknown>[],
    after: string | null | undefined,
    parent: string | null,
    onMade: (ids: string[]) => void = () => {},
  ): Promise<string[]> {
    const { pen } = this.#context;
    let { around, before } = this.#place(after, parent);
    const ids: string[] = [];
    for (let i = 0; i < blocks.length; i += MOST_BLOCKS) {
      const part = blocks.slice(i, i + MOST_BLOCKS);
      const there = this.#alreadyMade(part, around, before);
      const made = there.length > 0 ? there : await this.#added(around, part, before);
      ids.push(...made);
      onMade(ids);
      made.forEach((id, j) => this.#remember({ ...part[j]!, id }, around));
      if (before !== undefined) before = ids.at(-1)!;
      this.counts.changed += made.length - there.length;
    }
    return ids;
  }

  /** The words matter more than how they look, and that more than where they are. */
  async #added(
    around: string,
    blocks: Record<string, unknown>[],
    before?: string | null,
  ): Promise<string[]> {
    const { pen } = this.#context;
    const plain = (type?: string) =>
      blocks.map((block) => {
        const kind = type ?? (block.type as string);
        const { checked } = bodyOf(block);
        return { type: kind, [kind]: { rich_text: plainText(block), ...ticked(kind, checked) } };
      });
    const attempts = [
      () => pen.insert(around, blocks, before),
      () => pen.insert(around, plain(), before),
      () => pen.insert(this.#page.id, plain('paragraph')),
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
    const others = new Set(Object.values(this.#context.ledger.made).map(bareId));
    const since = Date.parse(this.#context.since) - CLOCK_ERROR;
    const ids = blocks.map((block, i) => {
      const there = siblings[start + i] as (NotionBlock & { created_time?: string }) | undefined;
      if (!there?.id || there.type !== block.type || others.has(bareId(there.id))) return undefined;
      if (!(Date.parse(there.created_time ?? '') >= since)) return undefined;
      const says = (value: NotionBlock) => fold(flatText(this.#words(value))).text;
      return says(there) === says(block as NotionBlock) ? there.id : undefined;
    });
    return ids.every((id) => id !== undefined) ? ids : [];
  }

  #typeOf(kind: BlockKind): string {
    const level = /^heading([123])$/.exec(kind)?.[1];
    if (!level) return TYPES[kind as keyof typeof TYPES];
    return this.#page.headings?.[Number(level) as 1 | 2 | 3] ?? `heading_${level}`;
  }

  /** A block of a type for a text, or several if one cannot hold it. */
  #blocks(type: string, inlines: readonly Inline[], checked = false): Record<string, unknown>[] {
    const text = writeText(inlines, undefined, this.#taken);
    const parts: Record<string, unknown>[][] = [];
    for (let i = 0; i === 0 || i < text.length; i += MOST_ITEMS)
      parts.push(text.slice(i, i + MOST_ITEMS));
    return parts.map((rich_text) => ({ type, [type]: { rich_text, ...ticked(type, checked) } }));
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

const plainText = (block: NotionBlock): Record<string, unknown>[] =>
  richText(bodyOf(block).rich_text).map((item) => ({
    type: 'text',
    text: { content: item.text?.content ?? item.equation?.expression ?? '@' },
  }));

const ticked = (type: string, checked = false) => (type === 'to_do' ? { checked } : {});

/** Whether an insert comes right after the last of the others. */
const follows = (insert: Insert, chain: readonly Insert[]): boolean =>
  insert.after === chain.at(-1)!.id && insert.parent === chain[0]!.parent;

/** Whether nothing at all is different, looks included. */
function sameRuns(a: readonly Inline[], b: readonly Inline[]): boolean {
  const units = (inlines: readonly Inline[]) =>
    inlines
      .flatMap(({ text, break: lineBreak, styles, ...run }) =>
        text
          .split('')
          .concat(lineBreak ? ['\n'] : [])
          .map((unit) =>
            JSON.stringify([unit, [...(styles ?? [])].sort(), run.link, run.equation]),
          ),
      )
      .join();
  return units(a) === units(b);
}
