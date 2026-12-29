import type { Block, Inline } from './book.ts';

/** What a block of text can be turned into. Headings have the levels that the book shows, which may not be the source's. */
export type TextKind =
  'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'number' | 'todo' | 'quote';

/** What can be put in or made of a block of text. */
export type BlockKind = TextKind | 'callout';

/** Where a block goes. */
interface Target {
  /** The block of the same parent that it follows, or `null` for the first place. */
  after: string | null;
  /** The list item, quote or callout that it is in, or `null`. */
  parent: string | null;
}

/** What a new block is. */
export type NewBlock =
  | { kind: BlockKind; inlines: Inline[]; checked?: boolean }
  | { kind: 'divider'; inlines?: undefined; checked?: undefined }
  /** `language` is one of `CODE_LANGUAGES`. */
  | {
      kind: 'code';
      text: string;
      language?: string;
      inlines?: undefined;
      checked?: undefined;
    };

/**
 * One change that a reader made to a book whose blocks have ids. What it changes is named by those ids, and it says what
 * was there before, so that nothing is overwritten that the reader has not seen. `base` is always what this change was
 * made to: as published, or as it was in the edit before.
 */
export type BookEdit =
  | { type: 'text'; id: string; base: Inline[]; inlines: Inline[] }
  | { type: 'kind'; id: string; base: BlockKind; kind: BlockKind }
  | { type: 'tick'; id: string; checked: boolean }
  /** `id` is made up by the reader's side, beginning with `NEW_ID`. Later edits may use it, also once the source has its own. */
  | ({ type: 'insert'; id: string } & Target & NewBlock)
  /** Puts a `movable` item elsewhere, with all that is in it. It keeps its id. */
  | ({ type: 'move'; id: string } & Target)
  | {
      type: 'delete';
      id: string;
      /** The words that were deleted: those of a text, code as one inline, the caption of a picture, or none. */
      base: Inline[];
      /** What `removable` said of a picture. */
      seen?: string;
    }
  /** The title of the whole book, on one line. `base` is what `Book.writing` said. */
  | { type: 'title'; id: typeof TITLE_ID; base: Inline[]; inlines: Inline[] }
  /** Only `text`, or `language` as well. */
  | { type: 'code'; id: string; base: string; text: string; language?: string }
  /** Of a picture or code. Without inlines it is taken away. */
  | { type: 'caption'; id: string; base: Inline[]; inlines: Inline[] }
  /** One cell of a table. `id` is that of the row, from `rowSources`. */
  | { type: 'cell'; id: string; column: number; base: Inline[]; inlines: Inline[] }
  /** `id` begins with `NEW_ID`. `after` is a row, or `null` for the first place. */
  | { type: 'insert-row'; id: string; table: string; after: string | null; cells: Inline[][] }
  | { type: 'delete-row'; id: string; table: string; base: Inline[][] };

export const TITLE_ID = 'title';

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

/** What stands for part of a block where only blocks have IDs: its `caption`, or the column of a row. */
export const partId = (id: string, part: 'caption' | number): string => `${id}/${part}`;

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
export type Move = Extract<BookEdit, { type: 'move' }>;
export type RowInsert = Extract<BookEdit, { type: 'insert-row' }>;

/** `known`: every text that the reader has seen or written there. */
export interface Change<T = Inline[]> {
  known: T[];
  inlines: T;
}

/** What a series of edits by one client comes to. */
export interface EditPlan {
  title?: Change;
  texts: Map<string, Change>;
  codes: Map<string, { known: string[]; text: string; language?: string }>;
  captions: Map<string, Change>;
  kinds: Map<string, BlockKind>;
  ticks: Map<string, boolean>;
  /** One after another, as each may refer to those before. They come before all else. */
  steps: (Insert | Move)[];
  deletes: Map<string, { known: Inline[][]; seen?: string }>;
  /** By row, then column. */
  cells: Map<string, Map<number, Change>>;
  rows: RowInsert[];
  rowDeletes: Map<string, { table: string; known: Inline[][][] }>;
}

export const hasWords = <T extends NewBlock>(
  block: T,
): block is T & { kind: BlockKind; inlines: Inline[] } => block.inlines !== undefined;

const changed = (before: Change | undefined, base: Inline[], inlines: Inline[]): Change => ({
  known: [...(before?.known ?? []), base, inlines],
  inlines,
});

export function planEdits(edits: readonly BookEdit[], resolve: (id: string) => string): EditPlan {
  const plan: EditPlan = {
    texts: new Map(),
    codes: new Map(),
    captions: new Map(),
    kinds: new Map(),
    ticks: new Map(),
    steps: [],
    deletes: new Map(),
    cells: new Map(),
    rows: [],
    rowDeletes: new Map(),
  };
  const resolved = (id: string | null) => (id === null ? null : resolve(id));
  for (const edit of edits) {
    const id = resolve(edit.id);
    switch (edit.type) {
      case 'title':
        plan.title = changed(plan.title, edit.base, edit.inlines);
        break;
      case 'insert':
        // Resolved to another ID, it has been carried out.
        if (id === edit.id && !plan.steps.some((step) => step.id === id))
          plan.steps.push({ ...edit, after: resolved(edit.after), parent: resolved(edit.parent) });
        break;
      case 'insert-row': {
        if (id !== edit.id || plan.rows.some((row) => row.id === id)) break;
        const [table, after] = [resolve(edit.table), resolved(edit.after)];
        plan.rows.push({ ...edit, table, after, cells: [...edit.cells] });
        break;
      }
      case 'cell': {
        const added = plan.rows.find((row) => row.id === id);
        if (added) {
          while (added.cells.length < edit.column) added.cells.push([]);
          added.cells[edit.column] = edit.inlines;
          break;
        }
        const copy = resolve(partId(id, edit.column));
        if (copy !== partId(id, edit.column)) {
          plan.texts.set(copy, changed(plan.texts.get(copy), edit.base, edit.inlines));
          break;
        }
        const row = plan.cells.get(id) ?? new Map<number, Change>();
        row.set(edit.column, changed(row.get(edit.column), edit.base, edit.inlines));
        plan.cells.set(id, row);
        break;
      }
      case 'delete-row': {
        const added = plan.rows.find((row) => row.id === id);
        if (added) {
          const { table } = added;
          const others = plan.rows.filter((row) => row.table !== table);
          plan.rows = [
            ...others,
            ...without(
              plan.rows.filter((row) => row.table === table),
              added,
            )!,
          ];
          break;
        }
        const cells = plan.cells.get(id);
        const known = edit.base.map((base, i) => [...(cells?.get(i)?.known ?? []), base]);
        plan.rowDeletes.set(id, { table: resolve(edit.table), known });
        plan.cells.delete(id);
        break;
      }
      case 'move':
        planMove(plan, { ...edit, id, after: resolved(edit.after), parent: resolved(edit.parent) });
        break;
      default:
        if (edit.type === 'caption' && resolve(partId(id, 'caption')) !== partId(id, 'caption'))
          planChange(plan, { ...edit, type: 'text' }, resolve(partId(id, 'caption')));
        else planChange(plan, edit, id);
    }
  }
  const { texts, codes, captions, kinds, ticks, deletes } = plan;
  for (const id of deletes.keys())
    for (const map of [texts, codes, captions, kinds, ticks]) map.delete(id);
  return plan;
}

const isInsert = (step: Insert | Move): step is Insert => step.type === 'insert';

interface Step {
  id: string;
  after: string | null;
  parent?: string | null;
}

/** What stands right before one block when another is put after it. `undefined` if the steps do not say. */
function placeBefore(steps: readonly Step[], own: Step, follower: Step): string | null | undefined {
  const row: (string | null)[] = [own.after, own.id];
  for (const step of steps.slice(steps.indexOf(own) + 1, steps.indexOf(follower))) {
    if (row.includes(step.id)) row.splice(row.indexOf(step.id), 1);
    const isHere = step.after !== null || step.parent === own.parent;
    if (isHere && row.includes(step.after)) row.splice(row.indexOf(step.after) + 1, 0, step.id);
  }
  return row[row.indexOf(own.id) - 1];
}

/**
 * The other steps, as they are without this one: what follows it goes after the one before it.
 * @returns `undefined` if they need it
 */
function without<T extends Step>(steps: readonly T[], own: T): T[] | undefined {
  if (steps.some(({ id, parent }) => parent === own.id || (id === own.id && parent !== own.parent)))
    return undefined;
  const out: T[] = [];
  for (const step of steps) {
    if (step === own) continue;
    if (step.id === own.id) return undefined;
    if (step.after !== own.id) {
      out.push(step);
      continue;
    }
    const after = placeBefore(steps, own, step);
    if (after === undefined) return undefined;
    out.push({ ...step, after, ...(own.parent !== undefined && { parent: own.parent }) });
  }
  return out;
}

function planMove(plan: EditPlan, move: Move): void {
  const { steps } = plan;
  const own = steps.filter((step) => step.id === move.id);
  const [before] = own;
  if (own.length === 1 && before && isInsert(before)) {
    // It goes there in the first place, and what is in it comes after it.
    const family = new Set([move.id]);
    for (const step of steps) if (family.has(step.parent ?? '')) family.add(step.id);
    const inside = steps.filter((step) => step !== before && family.has(step.id));
    const others = without(
      steps.filter((step) => !inside.includes(step)),
      before,
    );
    const isApart = !others?.some(({ after, parent }) => family.has(after ?? parent ?? ''));
    if (others && isApart) {
      plan.steps = [...others, { ...before, after: move.after, parent: move.parent }, ...inside];
      return;
    }
  }
  const last = own.at(-1);
  const isPassed = steps.some(({ after }) => after === move.id);
  if (last && !isInsert(last) && !isPassed) steps.splice(steps.indexOf(last), 1);
  steps.push(move);
}

/**
 * Whether a block that has nothing in it gets its new kind before the steps, which may put something in it or move it as a
 * list item. Otherwise it does last, when what was in it may be gone.
 */
export const isKindFirst = ({ steps, kinds }: EditPlan, id: string): boolean =>
  /^(?:bullet|number|todo)$/.test(kinds.get(id) ?? '') ||
  !steps.some((step) => step.id === id && step.type === 'move');

function planChange(
  plan: EditPlan,
  edit: Extract<BookEdit, { type: 'text' | 'code' | 'caption' | 'kind' | 'tick' | 'delete' }>,
  id: string,
): void {
  const { texts, codes, captions, kinds, ticks, deletes } = plan;
  const added = plan.steps.filter(isInsert).find((step) => step.id === id);
  if (added) {
    if (edit.type === 'text' && hasWords(added)) added.inlines = edit.inlines;
    else if (edit.type === 'kind' && hasWords(added)) added.kind = edit.kind;
    else if (edit.type === 'tick' && hasWords(added)) added.checked = edit.checked;
    else if (edit.type === 'code' && added.kind === 'code') {
      added.text = edit.text;
      if (edit.language !== undefined) added.language = edit.language;
    } else if (edit.type === 'delete') {
      captions.delete(id);
      const left = without(plan.steps, added);
      if (left) plan.steps = left;
      else {
        // It is put in for the sake of the others, and taken out in the end.
        const words = added.kind === 'code' ? [{ text: added.text }] : (added.inlines ?? []);
        deletes.set(id, { known: [words, edit.base] });
      }
    } else if (edit.type === 'caption')
      captions.set(id, changed(captions.get(id), edit.base, edit.inlines));
    return;
  }
  switch (edit.type) {
    case 'text':
      texts.set(id, changed(texts.get(id), edit.base, edit.inlines));
      break;
    case 'caption':
      captions.set(id, changed(captions.get(id), edit.base, edit.inlines));
      break;
    case 'code': {
      const before = codes.get(id);
      const language = edit.language ?? before?.language;
      codes.set(id, {
        known: [...(before?.known ?? []), edit.base, edit.text],
        text: edit.text,
        ...(language !== undefined && { language }),
      });
      break;
    }
    case 'kind':
      kinds.set(id, edit.kind);
      break;
    case 'tick':
      ticks.set(id, edit.checked);
      break;
    case 'delete': {
      const moves = plan.steps.filter((step) => step.id === id);
      const left = moves.length === 1 ? without(plan.steps, moves[0]!) : undefined;
      if (left) plan.steps = left;
      const known = [
        ...(texts.get(id)?.known ?? []),
        ...(captions.get(id)?.known ?? []),
        ...(codes.get(id)?.known ?? []).map((text) => [{ text }]),
        edit.base,
      ];
      deletes.set(id, { known, ...(edit.seen !== undefined && { seen: edit.seen }) });
    }
  }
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
const isMention = (value: unknown): boolean =>
  isObject(value) &&
  (value.type === 'page'
    ? isId(value.id)
    : value.type === 'date' &&
      typeof value.start === 'string' &&
      (value.end === undefined || typeof value.end === 'string') &&
      (value.timeZone === undefined || typeof value.timeZone === 'string'));
const isInlines = (value: unknown): value is Inline[] =>
  Array.isArray(value) &&
  value.every(
    (run) =>
      isObject(run) &&
      typeof run.text === 'string' &&
      (run.link === undefined || typeof run.link === 'string') &&
      (run.equation === undefined || typeof run.equation === 'string') &&
      (run.mention === undefined || isMention(run.mention)) &&
      (run.styles === undefined || Array.isArray(run.styles)),
  );
const isCells = (value: unknown): value is Inline[][] =>
  Array.isArray(value) && value.length <= 100 && value.every(isInlines);
const isPlace = (value: unknown): boolean => value === null || isId(value);
const isLanguage = (value: unknown): boolean => value === undefined || typeof value === 'string';
const KINDS: readonly unknown[] = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'bullet',
  'number',
  'todo',
  'quote',
  'callout',
] satisfies BlockKind[];

function isBatch(value: unknown): value is EditBatch {
  if (!isObject(value) || !isId(value.client) || !Number.isSafeInteger(value.seq)) return false;
  if (typeof value.at !== 'string' || !Array.isArray(value.edits)) return false;
  return (value.seq as number) > 0 && value.edits.every(isEdit);
}

function isEdit(value: unknown): value is BookEdit {
  if (!isObject(value) || !isId(value.id)) return false;
  switch (value.type) {
    case 'text':
    case 'title':
    case 'caption':
      return isInlines(value.base) && isInlines(value.inlines);
    case 'code':
      return (
        typeof value.base === 'string' &&
        typeof value.text === 'string' &&
        isLanguage(value.language)
      );
    case 'kind':
      return KINDS.includes(value.kind);
    case 'tick':
      return typeof value.checked === 'boolean';
    case 'insert':
      return (
        value.id.startsWith(NEW_ID) &&
        isPlace(value.after) &&
        isPlace(value.parent) &&
        (value.kind === 'divider' ||
          (value.kind === 'code' && typeof value.text === 'string' && isLanguage(value.language)) ||
          (KINDS.includes(value.kind) && isInlines(value.inlines)))
      );
    case 'move':
      return isPlace(value.after) && isPlace(value.parent);
    case 'delete':
      return isInlines(value.base) && (value.seen === undefined || typeof value.seen === 'string');
    case 'cell':
      return (
        Number.isSafeInteger(value.column) &&
        (value.column as number) >= 0 &&
        (value.column as number) < 100 &&
        isInlines(value.base) &&
        isInlines(value.inlines)
      );
    case 'insert-row':
      return (
        value.id.startsWith(NEW_ID) &&
        isId(value.table) &&
        isPlace(value.after) &&
        isCells(value.cells)
      );
    case 'delete-row':
      return isId(value.table) && isCells(value.base);
    default:
      return false;
  }
}
