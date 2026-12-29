import type { Block, Book, Inline, ListBlock, ListItem, Section } from './book.ts';
import {
  copyId,
  pendingBatches,
  planEdits,
  resolveId,
  type EditBatch,
  type EditPlan,
  type Insert,
  type TextKind,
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
  let { sections } = book;
  for (const [client, own] of byClient) {
    const plan = planEdits(
      own.flatMap(({ edits }) => edits),
      (id) => resolveId(ledger, client, id),
    );
    sections = new Replay(plan, client).sections(sections);
  }
  return { ...book, sections };
}

class Replay {
  readonly #plan: EditPlan;
  readonly #client: string;
  /** By what they come after; `null` for the first place in the text. */
  readonly #after = new Map<string | null, Insert[]>();
  /** By what they are the first in. */
  readonly #first = new Map<string, Insert[]>();
  readonly #texts: EditPlan['texts'];

  constructor(plan: EditPlan, client: string) {
    this.#plan = plan;
    this.#client = client;
    this.#texts = new Map(plan.texts);
    for (const insert of plan.inserts) {
      const isFirst = insert.after === null && insert.parent !== null;
      const map: Map<string | null, Insert[]> = isFirst ? this.#first : this.#after;
      const key = isFirst ? insert.parent! : insert.after;
      // The last to be put after a block is next to it.
      map.set(key, [insert, ...(map.get(key) ?? [])]);
    }
  }

  sections(sections: readonly Section[]): Section[] {
    const out = sections.map((section, i) => {
      const before = i === 0 ? this.#take(this.#after, null) : [];
      const start = section.headingId ? this.#take(this.#after, section.headingId) : [];
      return {
        ...section,
        blocks: pack([...before, ...start, ...this.#entries(section.blocks)]),
      };
    });
    // Whatever has lost its place goes to the end.
    const rest: Entry[] = [];
    for (const map of [this.#first, this.#after] as Map<string | null, Insert[]>[])
      for (const key of [...map.keys()]) rest.push(...this.#take(map, key));
    for (const [id, { inlines }] of this.#texts)
      if (inlines.length > 0) rest.push(entry('paragraph', inlines, copyId(this.#client, id)));
    const last = out.at(-1);
    if (last) last.blocks = pack([...unpack(last.blocks), ...rest]);
    else if (rest.length > 0) out.push({ id: 'section-1', kind: 'chapter', blocks: pack(rest) });
    return out;
  }

  #take<K>(map: Map<K, Insert[]>, key: K): Entry[] {
    const inserts = map.get(key) ?? [];
    map.delete(key);
    return inserts.flatMap(({ id, kind, inlines, checked }) => [
      ...this.#inside(entry(kind, inlines, id, checked)),
      ...this.#take(this.#after, id),
    ]);
  }

  /** An entry that was just made, with what goes into it. */
  #inside(made: Entry): Entry[] {
    const holder = isLoose(made) ? made.item : made.block;
    if (holder.id && 'blocks' in holder)
      holder.blocks = pack([...unpack(holder.blocks), ...this.#take(this.#first, holder.id)]);
    return [made];
  }

  #entries(blocks: readonly Block[]): Entry[] {
    return unpack(blocks).flatMap((found): Entry[] => {
      const id = isLoose(found) ? found.item.id : found.block.id;
      const changed = this.#changed(found, id);
      return id === undefined ? changed : [...changed, ...this.#take(this.#after, id)];
    });
  }

  #changed(found: Entry, id: string | undefined): Entry[] {
    const holder = isLoose(found) ? found.item : found.block;
    const own = 'blocks' in holder ? holder.blocks[0] : holder;
    const text = id !== undefined && own?.id === id && isText(own) ? own : undefined;
    let inside: Block[] = [];
    if ('blocks' in holder)
      inside = pack([
        ...(id === undefined ? [] : this.#take(this.#first, id)),
        ...this.#entries(text ? holder.blocks.slice(1) : holder.blocks),
      ]);

    const isKnown = (known: readonly Inline[][] | undefined): boolean =>
      text !== undefined && (known?.some((inlines) => sameWords(inlines, text.inlines)) ?? false);
    const deleted = id === undefined ? undefined : this.#plan.deletes.get(id);
    if (inside.length === 0 && (isKnown(deleted) || (deleted && isDivider(holder)))) return [];

    let inlines = text?.inlines;
    const copy: Entry[] = [];
    const change = id === undefined ? undefined : this.#texts.get(id);
    if (change) {
      this.#texts.delete(id!);
      if (isKnown(change.known)) ({ inlines } = change);
      else if (change.inlines.length > 0) {
        const kind = kindOf(found) ?? 'paragraph';
        copy.push(entry(kind, change.inlines, copyId(this.#client, id!)));
      }
    }
    const kind = id === undefined ? undefined : this.#plan.kinds.get(id);
    const checked = id === undefined ? undefined : this.#plan.ticks.get(id);
    if (kind && text && inside.length === 0 && kindOf(found))
      return [entry(kind, inlines!, id!, checked), ...copy];

    const first = text ? [{ ...text, inlines: inlines! } as Block] : [];
    if (isLoose(found)) {
      const item = { ...found.item, blocks: [...first, ...inside] };
      if (checked !== undefined && found.list.marker === 'todo') item.checked = checked;
      return [{ ...found, item }, ...copy];
    }
    if ('blocks' in found.block)
      return [{ block: { ...found.block, blocks: [...first, ...inside] } }, ...copy];
    return [{ block: first[0] ?? found.block }, ...copy];
  }
}

type Text = Extract<Block, { type: 'paragraph' | 'heading' }>;
const isText = (block: Block): block is Text =>
  (block.type === 'paragraph' || block.type === 'heading') && block.editable === true;
const isDivider = (holder: Block | ListItem): boolean =>
  'type' in holder && holder.type === 'divider';

function kindOf(found: Entry): TextKind | undefined {
  if (isLoose(found)) return found.list.marker;
  const { block } = found;
  if (block.type === 'paragraph' || block.type === 'quote') return block.type;
  return block.type === 'heading' ? `heading${block.level}` : undefined;
}

function entry(kind: TextKind, inlines: Inline[], id: string, checked = false): Entry {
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
      return { block: { type: 'quote', id, blocks: [text] } };
    default:
      return {
        item: { id, blocks: [text], ...(kind === 'todo' && { checked }) },
        list: { marker: kind },
      };
  }
}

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
