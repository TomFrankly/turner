import type { Block, Inline } from './book.ts';

/** What a block of text can be turned into. Headings have the levels that the book shows, which may not be the source's. */
export type TextKind =
  'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'number' | 'todo' | 'quote';

/**
 * One change that a reader made to a book whose blocks have ids. What it changes is named by those ids, and it says what
 * was there before, so that nothing is overwritten that the reader has not seen.
 */
export type BookEdit =
  | {
      type: 'text';
      id: string;
      /** The text that this change was made to: as published, or as it was in the edit before. */
      base: Inline[];
      inlines: Inline[];
    }
  | { type: 'kind'; id: string; base: TextKind; kind: TextKind }
  | { type: 'tick'; id: string; checked: boolean }
  | {
      type: 'insert';
      /** Made up by the reader's side, beginning with `NEW_ID`. Later edits may use it, also once the source has its own. */
      id: string;
      /** The block of the same parent that it follows, or `null` for the first place. */
      after: string | null;
      /** The list item, quote or callout that it is in, or `null`. */
      parent: string | null;
      kind: TextKind;
      inlines: Inline[];
      checked?: boolean;
    }
  | {
      type: 'delete';
      id: string;
      /** The text that was deleted. A block without text of its own has none. */
      base: Inline[];
    };

export const NEW_ID = 'new-';

/** How far a book's edits have come. */
export type SaveState =
  /** Everything the reader wrote is where the book comes from, or safely on its way there. */
  | { kind: 'saved' }
  | { kind: 'saving' }
  /** Kept on this device. `final`: trying again will not help, as when the reader may not change the source. */
  | { kind: 'failed'; message: string; final: boolean };

/** Where edits go. */
export interface BookSaver {
  /** Takes them in the order in which they were made. They are kept on the device before this returns. */
  save(edits: readonly BookEdit[]): void;
  /** Sends what has not been sent, as when the page is about to be hidden. */
  flush(): void;
  readonly state: SaveState;
  /** Returns a function that ends it. */
  subscribe(listener: (state: SaveState) => void): () => void;
}

/** Whether the reader may change the words of a block. */
export const isEditable = (block: Block): boolean =>
  (block.type === 'paragraph' || block.type === 'heading') && block.editable === true;

/** Edits on their way to the source. */
export interface EditBatch {
  /** Made up by each session of a reader. */
  client: string;
  /** Counts the batches of a client from 1. */
  seq: number;
  /** When it was made, ISO 8601. */
  at: string;
  edits: BookEdit[];
}

/** Part of a published book: which edits are in it. */
export interface EditLedger {
  /** The last batch of each client. */
  done: Record<string, number>;
  /** The source's IDs for blocks that readers added, by the ID they gave them. */
  made: Record<string, string>;
}

/** The ID under which a reader's version of a block is put beside the block, if that was changed in the source meanwhile. */
export const copyId = (client: string, id: string): string => `${NEW_ID}${client}/${id}`;

/** The block that a client means. */
export function resolveId(ledger: EditLedger, client: string, id: string): string {
  let found = id;
  // A block may have been replaced more than once.
  for (let i = 0; i < 50; i++) {
    const next = own(ledger.made, copyId(client, found)) ?? own(ledger.made, found);
    if (next === undefined || next === found) break;
    found = next;
  }
  return found;
}

const own = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** The batches that are not in a book yet, in order. One that comes after a gap waits for those before it. */
export function pendingBatches(batches: readonly EditBatch[], ledger: EditLedger): EditBatch[] {
  const next = new Map<string, number>();
  const seen = new Set<string>();
  return [...batches]
    .sort((a, b) => (a.client === b.client ? a.seq - b.seq : 0))
    .filter(({ client, seq }) => {
      const key = `${client} ${seq}`;
      const done = own(ledger.done, client);
      if (seen.has(key) || seq <= (done ?? 0)) return false;
      const expected = next.get(client) ?? (done === undefined ? seq : done + 1);
      if (seq !== expected) return false;
      seen.add(key);
      next.set(client, seq + 1);
      return true;
    });
}

export type Insert = Extract<BookEdit, { type: 'insert' }>;

/** What a series of edits by one client comes to. */
export interface EditPlan {
  /** `known`: every text that the reader has seen or written in the block. */
  texts: Map<string, { known: Inline[][]; inlines: Inline[] }>;
  kinds: Map<string, TextKind>;
  ticks: Map<string, boolean>;
  inserts: Insert[];
  deletes: Map<string, Inline[][]>;
}

export function planEdits(edits: readonly BookEdit[], resolve: (id: string) => string): EditPlan {
  const texts: EditPlan['texts'] = new Map();
  const kinds: EditPlan['kinds'] = new Map();
  const ticks: EditPlan['ticks'] = new Map();
  const deletes: EditPlan['deletes'] = new Map();
  let inserts: Insert[] = [];
  for (const edit of edits) {
    const id = resolve(edit.id);
    if (edit.type === 'insert') {
      // Resolved to another ID, it has been carried out.
      if (id !== edit.id || inserts.some((insert) => insert.id === id)) continue;
      const after = edit.after === null ? null : resolve(edit.after);
      const parent = edit.parent === null ? null : resolve(edit.parent);
      inserts.push({ ...edit, after, parent });
      continue;
    }
    const added = inserts.find((insert) => insert.id === id);
    if (added && edit.type === 'text') added.inlines = edit.inlines;
    else if (added && edit.type === 'kind') added.kind = edit.kind;
    else if (added && edit.type === 'tick') added.checked = edit.checked;
    else if (added) {
      inserts = inserts.filter((insert) => insert !== added);
      for (const insert of inserts) {
        if (insert.after === id) insert.after = added.after;
        if (insert.parent !== id) continue;
        insert.parent = added.parent;
        insert.after ??= added.after;
      }
    } else if (edit.type === 'text') {
      const known = texts.get(id)?.known ?? [];
      texts.set(id, { known: [...known, edit.base, edit.inlines], inlines: edit.inlines });
    } else if (edit.type === 'kind') kinds.set(id, edit.kind);
    else if (edit.type === 'tick') ticks.set(id, edit.checked);
    else deletes.set(id, [...(texts.get(id)?.known ?? []), edit.base]);
  }
  for (const id of deletes.keys()) for (const map of [texts, kinds, ticks]) map.delete(id);
  return { texts, kinds, ticks, inserts, deletes };
}

const FORM = 1;
const START = '{"turner":';

/** Batches as lines of text, for a place that holds only text and that others may write in too. */
export const writeBatches = (batches: readonly EditBatch[]): string =>
  batches.map((batch) => JSON.stringify({ turner: FORM, ...batch })).join('\n');

/** @returns the batches, and the lines that are something else and must stay */
export function readBatches(text: string): { batches: EditBatch[]; others: string[] } {
  const batches: EditBatch[] = [];
  const others: string[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    if (!line.startsWith(START)) {
      others.push(line);
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      // Cut off. Whoever wrote it finds it missing, and writes it again.
      continue;
    }
    const { turner, ...batch } = value as EditBatch & { turner: number };
    if (turner !== FORM) others.push(line);
    else if (isBatch(batch)) batches.push(batch);
  }
  return { batches, others };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value !== '__proto__' && value.length < 300;
const isInlines = (value: unknown): value is Inline[] =>
  Array.isArray(value) &&
  value.every(
    (run) =>
      isObject(run) &&
      typeof run.text === 'string' &&
      (run.link === undefined || typeof run.link === 'string') &&
      (run.equation === undefined || typeof run.equation === 'string') &&
      (run.styles === undefined || Array.isArray(run.styles)),
  );
const KINDS: readonly unknown[] = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'bullet',
  'number',
  'todo',
  'quote',
] satisfies TextKind[];

function isBatch(value: unknown): value is EditBatch {
  if (!isObject(value) || !isId(value.client) || !Number.isSafeInteger(value.seq)) return false;
  if (typeof value.at !== 'string' || !Array.isArray(value.edits)) return false;
  return (value.seq as number) > 0 && value.edits.every(isEdit);
}

function isEdit(value: unknown): value is BookEdit {
  if (!isObject(value) || !isId(value.id)) return false;
  switch (value.type) {
    case 'text':
      return isInlines(value.base) && isInlines(value.inlines);
    case 'kind':
      return KINDS.includes(value.kind);
    case 'tick':
      return typeof value.checked === 'boolean';
    case 'insert':
      return (
        value.id.startsWith(NEW_ID) &&
        (value.after === null || isId(value.after)) &&
        (value.parent === null || isId(value.parent)) &&
        KINDS.includes(value.kind) &&
        isInlines(value.inlines)
      );
    case 'delete':
      return isInlines(value.base);
    default:
      return false;
  }
}
