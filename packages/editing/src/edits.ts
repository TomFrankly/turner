import { type BlockKind, type BookEdit, type Inline, partId, TITLE_ID } from '@turner/core';
import { type Document, type DocumentBlock, isNamed, isPart, temporaryId } from './document.ts';

interface Told {
  readonly block: DocumentBlock;
  /** The id of the block that it is in. */
  readonly parent: string | null;
}

/** Tells what was changed since it was last asked, in terms of the ids that the source of the book knows. */
export class EditLog {
  /** What the source has, or will have by the edits so far. */
  #told: ReadonlyMap<string, Told>;
  #latest: Document;
  /** Blocks and rows that came back after their deletion had been told, and have another id there. */
  readonly #renamed = new Map<string, string>();
  readonly #deleted = new Set<string>();
  /** Pictures, and what they are in, whose deletion is still to be told as it could not be taken back. */
  readonly #held = new Set<string>();
  /** What was put in meanwhile. Where that is in relation to them, the source could not be told. */
  readonly #meanwhile = new Set<string>();

  constructor(document: Document) {
    this.#latest = document;
    this.#told = toldOf(document);
  }

  /**
   * In an order in which they can be carried out one by one. No edit puts a picture back, so its deletion is told only
   * when nobody can undo it any more: when this is the `last` time.
   */
  take(document: Document, last = false): BookEdit[] {
    if (this.#latest.blocks === document.blocks && !(last && this.#held.size)) return [];
    this.#latest = document;
    const told = toldOf(document);
    const edits: BookEdit[] = [];
    const [before, anew] = this.#withoutStrays(told);
    /** The latest block at every depth: that at the depth above is the parent. */
    const latest: (string | undefined)[] = [];
    let section = -1;
    for (const block of document.blocks) {
      while (section < block.section)
        latest[0] = document.frame.sections[++section]?.headingId ?? latest[0];
      if (isPart(block) && block.kind !== 'code') {
        this.#comparePart(before.get(block.id)?.block, block, edits);
        continue;
      }
      latest.length = block.depth + 1;
      if (!isNamed(block.id) || (block.kind === 'solid' && block.row !== undefined)) continue;
      const was = before.get(block.id);
      const target = {
        after: latest[block.depth] ?? null,
        parent: latest[block.depth - 1] ?? null,
      };
      if (!was) {
        this.#rename(block.id);
        this.#meanwhile.add(block.id);
        const id = this.#nameOf(block.id);
        const made = newOf(block);
        if (made) edits.push({ type: 'insert', id, ...target, ...made });
      } else {
        if (was.parent !== told.get(block.id)!.parent)
          edits.push({ type: 'move', id: this.#nameOf(block.id), ...target });
        this.#compare(was.block, block, edits);
      }
      latest[block.depth] = this.#nameOf(block.id);
    }
    this.#compareRows(before, document, edits);
    edits.push(...anew);
    this.#told = this.#delete(before, told, last, edits);
    return edits;
  }

  /**
   * When a picture comes back, what was put in without it may be on its wrong side. As only list items can be moved, that
   * is put in anew.
   * @returns what the source is to be taken to have, and the deletions that make it so
   */
  #withoutStrays(told: ReadonlyMap<string, Told>): [ReadonlyMap<string, Told>, BookEdit[]] {
    const before = new Map(this.#told);
    const deletions: BookEdit[] = [];
    const back = [...this.#held].filter((id) => told.has(id));
    if (!back.length) return [before, deletions];
    const inside = new Map<string, string[]>();
    for (const [id, { block, parent }] of told)
      if (parent !== null && !PART.test(block.kind))
        inside.set(parent, [...(inside.get(parent) ?? []), id]);
    const isStray = (id: string): boolean =>
      this.#meanwhile.has(id) && before.has(id) && (inside.get(id) ?? []).every(isStray);
    const forget = (id: string) => {
      (inside.get(id) ?? []).toReversed().forEach(forget);
      const { block } = before.get(id)!;
      deletions.push({ type: 'delete', id: this.#nameOf(id), base: baseOf(block) });
      this.#deleted.add(id);
      before.delete(id);
      before.delete(partId(id, 'caption'));
    };
    const places = new Set(back.map((id) => told.get(id)!.parent));
    const strays = [...told].filter(([id, { parent }]) => places.has(parent) && isStray(id));
    for (const [id] of strays.toReversed()) if (before.has(id)) forget(id);
    return [before, deletions];
  }

  #nameOf(id: string): string {
    return this.#renamed.get(id) ?? id;
  }

  #rename(id: string): void {
    if (this.#deleted.delete(id)) this.#renamed.set(id, temporaryId());
  }

  #compare(was: DocumentBlock, block: DocumentBlock, edits: BookEdit[]): void {
    if (was === block) return;
    const id = this.#nameOf(block.id);
    const told = was.kind === block.kind ? was.checked : false;
    if (was.kind === 'solid' || block.kind === 'solid') return;
    if (block.kind === 'code') {
      if (!was.text.equals(block.text))
        edits.push({ type: 'code', id, base: was.text.text, text: block.text.text });
      return;
    }
    if (was.kind !== block.kind)
      edits.push({ type: 'kind', id, base: was.kind as BlockKind, kind: block.kind as BlockKind });
    if (block.checked !== undefined && block.checked !== told)
      edits.push({ type: 'tick', id, checked: block.checked });
    if (!was.text.equals(block.text))
      edits.push({ type: 'text', id, base: wordsOf(was), inlines: wordsOf(block) });
  }

  #comparePart(was: DocumentBlock | undefined, part: DocumentBlock, edits: BookEdit[]): void {
    if (was === part || part.kind === 'solid') return;
    const { kind, text, owner, cell } = part;
    if (was && was.kind !== 'solid' && was.text.equals(text)) return;
    const change = { base: was ? wordsOf(was) : [], inlines: wordsOf(part) };
    if (kind === 'title') edits.push({ type: 'title', id: TITLE_ID, ...change });
    if (kind === 'caption' && (was || text.length))
      edits.push({ type: 'caption', id: this.#nameOf(owner!), ...change });
    // The others of its row are new too.
    if (kind === 'cell' && was)
      edits.push({ type: 'cell', id: this.#nameOf(cell!.row), column: cell!.column, ...change });
  }

  /** Rows that came and went. The new ones first, as the last row of a table cannot be deleted. */
  #compareRows(before: ReadonlyMap<string, Told>, { blocks }: Document, edits: BookEdit[]): void {
    const present = new Set<string>();
    let after: { table: string; row: string } | null = null;
    blocks.forEach((block, i) => {
      if (block.kind === 'solid') {
        if (block.row !== undefined) after = { table: block.row, row: block.id };
        return;
      }
      if (!block.cell || block.cell.column > 0) return;
      const { table, row } = block.cell;
      present.add(row);
      if (!before.has(block.id)) {
        this.#rename(row);
        const cells: Inline[][] = [];
        for (let at = i; ; at++) {
          const cell = blocks[at];
          if (cell?.kind !== 'cell' || cell.cell!.row !== row) break;
          cells.push(wordsOf(cell));
        }
        const previous = after?.table === table ? this.#nameOf(after.row) : null;
        const id = this.#nameOf(row);
        edits.push({ type: 'insert-row', id, table, after: previous, cells });
      }
      after = { table, row };
    });
    const gone = new Map<string, { table: string; base: Inline[][] }>();
    for (const { block } of before.values()) {
      if (block.kind !== 'cell' || present.has(block.cell!.row)) continue;
      const { table, row } = block.cell!;
      if (!gone.has(row)) gone.set(row, { table, base: [] });
      gone.get(row)!.base.push(wordsOf(block));
    }
    for (const [row, { table, base }] of gone) {
      edits.push({ type: 'delete-row', id: this.#nameOf(row), table, base });
      this.#deleted.add(row);
    }
  }

  /** @returns `told` with what is gone without having been said to be */
  #delete(
    before: ReadonlyMap<string, Told>,
    told: Map<string, Told>,
    last: boolean,
    edits: BookEdit[],
  ): ReadonlyMap<string, Told> {
    const gone = [...before].filter(([id, { block }]) => !told.has(id) && !PART.test(block.kind));
    const inside = new Map<string, [string, Told][]>();
    for (const entry of gone) {
      const { parent } = entry[1];
      if (parent !== null) inside.set(parent, [...(inside.get(parent) ?? []), entry]);
    }
    this.#held.clear();
    /** @returns whether it has been told */
    const remove = (id: string, { block, parent }: Told): boolean => {
      // What is inside goes before what it is in.
      const isEmptied = (inside.get(id) ?? []).map((entry) => remove(...entry)).every(Boolean);
      if (!isNamed(id)) return true;
      const seen = typeof block.removable === 'string' ? block.removable : undefined;
      const caption = before.get(partId(id, 'caption'));
      if (!isEmptied || (seen !== undefined && !last)) {
        this.#held.add(id);
        told.set(id, { block, parent });
        if (caption) told.set(caption.block.id, caption);
        return false;
      }
      const isPicture = block.kind === 'solid' && caption;
      edits.push({
        type: 'delete',
        id: this.#nameOf(id),
        base: isPicture ? wordsOf(caption.block) : baseOf(block),
        ...(seen !== undefined && { seen }),
      });
      this.#deleted.add(id);
      return true;
    };
    for (const [id, entry] of gone.toReversed())
      if (entry.parent === null || !gone.some(([other]) => other === entry.parent))
        remove(id, entry);
    if (!this.#held.size) this.#meanwhile.clear();
    return told;
  }
}

const PART = /^(title|caption|cell)$/;

const wordsOf = (block: DocumentBlock): Inline[] =>
  block.kind === 'solid' ? [] : block.text.toInlines();

const baseOf = (block: DocumentBlock): Inline[] =>
  block.kind === 'code' ? [{ text: block.text.text }] : wordsOf(block);

function toldOf({ blocks }: Document): Map<string, Told> {
  const told = new Map<string, Told>();
  const latest: string[] = [];
  for (const block of blocks) {
    if (!PART.test(block.kind)) {
      latest.length = block.depth;
      latest[block.depth] = block.id;
    }
    told.set(block.id, { block, parent: latest[block.depth - 1] ?? null });
  }
  return told;
}

function newOf(block: DocumentBlock) {
  if (block.kind === 'solid') return block.block.type === 'divider' ? DIVIDER : null;
  const { kind, text, checked } = block;
  if (kind === 'code') {
    const language = block.code?.language;
    return { kind, text: text.text, ...(language !== undefined && { language }) } as const;
  }
  const inlines = text.toInlines();
  return { kind: kind as BlockKind, inlines, ...(checked !== undefined && { checked }) };
}
const DIVIDER = { kind: 'divider' } as const;
