import type { Block, Book, Inline, ListBlock, ListItem, Section, TableBlock } from './book.ts';
import {
  copyId,
  isKindFirst,
  hasWords,
  partId,
  pendingBatches,
  planEdits,
  resolveId,
  type BlockKind,
  type EditBatch,
  type EditPlan,
  type Insert,
} from './edit.ts';
import { sameWords } from './fold.ts';

/** An item of a list, taken out of it. */
interface Loose {
  item: ListItem;
  list: Pick<ListBlock, 'marker' | 'start'>;
}
type Entry = { block: Block } | Loose;

const isLoose = (entry: Entry): entry is Loose => 'item' in entry;

/**
 * A published book with the edits that are still on their way to its source, as the source is going to take them: where a
 * block was changed there in the meantime, the reader's version comes after it.
 */
export function withEdits(book: Book, batches: readonly EditBatch[]): Book {
  const ledger = book.edits ?? { done: {}, made: {} };
  const byClient = new Map<string, EditBatch[]>();
  for (const batch of pendingBatches(batches, ledger))
    byClient.set(batch.client, [...(byClient.get(batch.client) ?? []), batch]);
  let edited = book;
  for (const [client, own] of byClient) {
    const plan = planEdits(
      own.flatMap(({ edits }) => edits),
      (id) => resolveId(ledger, client, id),
    );
    edited = titled(edited, plan.title);
    edited = { ...edited, sections: new Replay(edited.sections, plan, client).sections() };
  }
  return edited;
}

function titled(book: Book, change: EditPlan['title']): Book {
  const { title } = book.writing ?? {};
  if (!title || !change?.known.some((known) => sameWords(known, title))) return book;
  const words = change.inlines.map(({ text }) => text).join('');
  return {
    ...book,
    meta: { ...book.meta, title: words.trim() || book.meta.title },
    writing: { ...book.writing, title: change.inlines },
  };
}

/** A block or list item with what is inside it. */
interface Node {
  entry: Entry;
  id?: string;
  /** Its own words, if readers can change them. */
  text?: Text;
  inside: Node[];
}

class Replay {
  readonly #plan: EditPlan;
  readonly #client: string;
  readonly #sections: { section: Section; nodes: Node[] }[];

  constructor(sections: readonly Section[], plan: EditPlan, client: string) {
    this.#plan = plan;
    this.#client = client;
    this.#sections = sections.map((section) => ({ section, nodes: open(section.blocks) }));
  }

  sections(): Section[] {
    const { steps, texts, codes, captions, cells, rows, rowDeletes, ticks, kinds } = this.#plan;
    const left = new Map(kinds);
    for (const id of kinds.keys())
      if (isKindFirst(this.#plan, id) && this.#convert(id, kinds.get(id)!)) left.delete(id);
    for (const step of steps) {
      if (step.type === 'insert') this.#place(nodeOf(made(step)), step.after, step.parent);
      else this.#move(step.id, step.after, step.parent);
    }
    for (const [id, { known, inlines }] of texts) {
      const node = this.#find(id)?.node;
      if (node?.text && isKnown(known, node.text.inlines)) node.text = { ...node.text, inlines };
      else this.#copy(id, words((node && kindOf(node.entry)) ?? 'paragraph', inlines));
    }
    for (const [id, { known, text, language }] of codes) {
      const block = this.#block(id, 'code');
      if (block && known.includes(block.text)) {
        block.text = text;
        if (language !== undefined) block.language = language;
        if (block.language === PLAIN) delete block.language;
      } else if (text !== '')
        this.#copy(id, {
          block: { type: 'code', text, ...(language && language !== PLAIN && { language }) },
        });
    }
    for (const [id, { known, inlines }] of captions) {
      const block = this.#block(id, 'image') ?? this.#block(id, 'code');
      if (block && isKnown(known, block.caption ?? [])) {
        if (inlines.length > 0) block.caption = inlines;
        else delete block.caption;
      } else this.#copy(id, words('paragraph', inlines), partId(id, 'caption'));
    }
    for (const row of rows) {
      const table = this.#block(row.table, 'table');
      if (!table?.rowSources) continue;
      const at = row.after === null ? 0 : indexOfRow(table, row.after) + 1 || table.rows.length;
      table.rows.splice(at, 0, row.cells);
      table.rowSources.splice(at, 0, { id: row.id, editable: true });
    }
    for (const [id, changes] of cells) this.#writeCells(id, changes);
    for (const [id, { table: tableId, known }] of rowDeletes) {
      const table = this.#block(tableId, 'table');
      const at = table ? indexOfRow(table, id) : -1;
      if (!table || at < 0 || table.rows.length < 2) continue;
      if (!table.rows[at]!.every((cell, i) => isKnown(known[i] ?? [[]], cell))) continue;
      table.rows.splice(at, 1);
      table.rowSources!.splice(at, 1);
    }
    for (const [id, checked] of ticks) {
      const entry = this.#find(id)?.node.entry;
      if (entry && isLoose(entry) && entry.list.marker === 'todo') entry.item.checked = checked;
    }
    this.#delete();
    for (const [id, kind] of left) this.#convert(id, kind);
    return this.#sections.map(({ section, nodes }) => ({ ...section, blocks: close(nodes) }));
  }

  /** @returns whether it could be done, as there is nothing in the block */
  #convert(id: string, kind: BlockKind): boolean {
    const node = this.#find(id)?.node;
    if (!node?.text || node.inside.length > 0 || !kindOf(node.entry)) return false;
    const { entry } = node;
    const checked = isLoose(entry) && entry.item.checked;
    Object.assign(node, nodeOf(words(kind, node.text.inlines, id, checked || undefined)));
    return true;
  }

  #delete(): void {
    const left = new Map(this.#plan.deletes);
    // What is inside others goes before them.
    for (let before = -1; before !== left.size;) {
      before = left.size;
      for (const [id, { known, seen }] of left) {
        const found = this.#find(id);
        if (!found || found.node.inside.length > 0) continue;
        const { node, siblings } = found;
        if (canDelete(node, known, seen)) siblings.splice(siblings.indexOf(node), 1);
        left.delete(id);
      }
    }
  }

  #writeCells(id: string, changes: ReadonlyMap<number, { known: Inline[][]; inlines: Inline[] }>) {
    for (const node of this.#all()) {
      const table = 'block' in node.entry ? node.entry.block : undefined;
      const at = table?.type === 'table' ? indexOfRow(table, id) : -1;
      if (table?.type !== 'table' || at < 0) continue;
      const row = (table.rows[at] = [...table.rows[at]!]);
      for (const [column, { known, inlines }] of changes) {
        if (isKnown(known, row[column] ?? [])) {
          while (row.length < column) row.push([]);
          row[column] = inlines;
        } else this.#copy(node.id!, words('paragraph', inlines), partId(id, column));
      }
      return;
    }
    for (const [column, { inlines }] of changes)
      this.#copy(id, words('paragraph', inlines), partId(id, column));
  }

  *#all(nodes?: readonly Node[]): Generator<Node> {
    for (const node of nodes ?? this.#sections.flatMap(({ nodes }) => nodes)) {
      yield node;
      yield* this.#all(node.inside);
    }
  }

  #find(id: string): { node: Node; siblings: Node[] } | undefined {
    const within = (siblings: Node[]): { node: Node; siblings: Node[] } | undefined => {
      for (const node of siblings) {
        const found = node.id === id ? { node, siblings } : within(node.inside);
        if (found) return found;
      }
      return undefined;
    };
    for (const { nodes } of this.#sections) {
      const found = within(nodes);
      if (found) return found;
    }
    return undefined;
  }

  /** The block with this id, if it is of this type. It can be changed. */
  #block<T extends Block['type']>(id: string, type: T): Extract<Block, { type: T }> | undefined {
    const entry = this.#find(id)?.node.entry;
    const isIt = entry && !isLoose(entry) && entry.block.type === type;
    return isIt ? (entry.block as Extract<Block, { type: T }>) : undefined;
  }

  #place(node: Node, after: string | null, parent: string | null): void {
    const previous = after === null ? undefined : this.#find(after);
    if (previous) {
      previous.siblings.splice(previous.siblings.indexOf(previous.node) + 1, 0, node);
      return;
    }
    if (after === null) {
      const holder = parent === null ? this.#sections[0]?.nodes : this.#find(parent)?.node.inside;
      if (holder) return void holder.unshift(node);
    }
    const headed = this.#sections.find(({ section }) => section.headingId === after);
    if (after !== null && headed) return void headed.nodes.unshift(node);
    // Whatever has lost its place goes to the end.
    if (this.#sections.length === 0)
      this.#sections.push({ section: { id: 'section-1', kind: 'chapter', blocks: [] }, nodes: [] });
    this.#sections.at(-1)!.nodes.push(node);
  }

  #move(id: string, after: string | null, parent: string | null): void {
    const found = this.#find(id);
    const entry = found?.node.entry;
    if (!entry || !isLoose(entry) || !entry.item.movable) return;
    const targets = [after, parent].filter((target) => target !== null);
    if (targets.some((target) => [...this.#all([found.node])].some(({ id }) => id === target)))
      return;
    const { siblings, node } = found;
    siblings.splice(siblings.indexOf(node), 1);
    // It goes on from the list that it comes to.
    node.entry = { item: entry.item, list: { marker: entry.list.marker } };
    this.#place(node, after, parent);
  }

  /** Puts the reader's version beside a block. */
  #copy(id: string, entry: Entry, name = id): void {
    const node = nodeOf(entry);
    if (node.text?.inlines.length === 0) return;
    const copy = copyId(this.#client, name);
    if (node.text) node.text.id = copy;
    if (isLoose(entry)) entry.item.id = copy;
    else entry.block.id = copy;
    this.#place({ ...node, id: copy }, this.#find(id) ? id : '', null);
  }
}

/** Books say nothing of the language of such code. */
const PLAIN = 'plain text';

type Text = Extract<Block, { type: 'paragraph' | 'heading' }>;
const isText = (block: Block): block is Text =>
  (block.type === 'paragraph' || block.type === 'heading') && block.editable === true;

const isKnown = (known: readonly (readonly Inline[])[], text: readonly Inline[]): boolean =>
  known.some((inlines) => sameWords(inlines, text));

function canDelete(node: Node, known: readonly Inline[][], seen: string | undefined): boolean {
  if (node.text) return isKnown(known, node.text.inlines);
  if (isLoose(node.entry)) return false;
  const { block } = node.entry;
  if (block.type === 'code')
    return block.editable === true && known.some((text) => text[0]?.text === block.text);
  if (block.type === 'image')
    return (
      block.removable !== undefined &&
      block.removable === seen &&
      isKnown(known, block.caption ?? [])
    );
  return block.type === 'divider';
}

const indexOfRow = (table: TableBlock, id: string): number =>
  table.rowSources?.findIndex((row) => row.id === id) ?? -1;

function kindOf(found: Entry): BlockKind | undefined {
  if (isLoose(found)) return found.list.marker;
  const { block } = found;
  if (block.type === 'paragraph' || block.type === 'quote' || block.type === 'callout')
    return block.type;
  return block.type === 'heading' ? `heading${block.level}` : undefined;
}

function made(insert: Insert): Entry {
  const { id } = insert;
  if (hasWords(insert)) return words(insert.kind, insert.inlines, id, insert.checked);
  if (insert.kind === 'divider') return { block: { type: 'divider', id } };
  const { text, language } = insert;
  const about = { id, editable: true, captionEditable: true } as const;
  return {
    block: { type: 'code', text, ...(language && language !== PLAIN && { language }), ...about },
  };
}

function words(kind: BlockKind, inlines: Inline[], id = '', checked = false): Entry {
  const text: Block = { type: 'paragraph', id, editable: true, inlines };
  switch (kind) {
    case 'paragraph':
      return { block: text };
    case 'heading1':
    case 'heading2':
    case 'heading3': {
      const level = Number(kind.at(-1)) as 1 | 2 | 3;
      return { block: { type: 'heading', level, id, editable: true, inlines } };
    }
    case 'quote':
    case 'callout':
      return { block: { type: kind, id, blocks: [text] } };
    default:
      return {
        item: { id, blocks: [text], movable: true, ...(kind === 'todo' && { checked }) },
        list: { marker: kind },
      };
  }
}

function nodeOf(entry: Entry): Node {
  const holder = isLoose(entry) ? entry.item : entry.block;
  const id = holder.id === undefined ? {} : { id: holder.id };
  if (!('blocks' in holder)) {
    const own = { ...holder } as Block;
    if (own.type === 'table') {
      own.rows = [...own.rows];
      if (own.rowSources) own.rowSources = [...own.rowSources];
    }
    return { entry: { block: own }, ...id, ...(isText(own) && { text: own }), inside: [] };
  }
  const [first] = holder.blocks;
  const isOwn = first && holder.id !== undefined && first.id === holder.id && isText(first);
  const inside = open(isOwn ? holder.blocks.slice(1) : holder.blocks);
  const own = isLoose(entry)
    ? { item: { ...entry.item }, list: entry.list }
    : { block: { ...entry.block } };
  return { entry: own, ...id, ...(isOwn && { text: { ...first } }), inside };
}

const open = (blocks: readonly Block[]): Node[] => unpack(blocks).map(nodeOf);

const close = (nodes: readonly Node[]): Block[] =>
  pack(
    nodes.map(({ entry, text, inside }): Entry => {
      const blocks = [...(text ? [text] : []), ...close(inside)];
      if (isLoose(entry)) return { ...entry, item: { ...entry.item, blocks } };
      if ('blocks' in entry.block) return { block: { ...entry.block, blocks } };
      return { block: text ?? entry.block };
    }),
  );

const unpack = (blocks: readonly Block[]): Entry[] =>
  blocks.flatMap((block): Entry[] =>
    block.type === 'list' && block.id === undefined
      ? block.items.map((item) => ({ item, list: block }))
      : [{ block }],
  );

/** Puts items that follow each other into lists. Two lists that were apart stay apart. */
function pack(entries: readonly Entry[]): Block[] {
  const out: Block[] = [];
  const begun = new Set<Loose['list']>();
  let open: { block: ListBlock; from: Loose['list'] } | undefined;
  for (const found of entries) {
    if (!isLoose(found)) {
      out.push(found.block);
      open = undefined;
      continue;
    }
    const { item, list } = found;
    const isNew = !('items' in list);
    const fits = open?.from.marker === list.marker;
    if (open && fits && (isNew || open.from === list || !('items' in open.from))) {
      open.block.items.push(item);
      if (!isNew) open.from = list;
      continue;
    }
    const { marker, start } = list;
    const block: ListBlock = {
      type: 'list',
      marker,
      ...(start !== undefined && !begun.has(list) && { start }),
      items: [item],
    };
    out.push(block);
    begun.add(list);
    open = { block, from: list };
  }
  return out;
}
