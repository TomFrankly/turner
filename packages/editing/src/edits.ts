import type { BookEdit, Inline } from '@turner/core';
import { type Document, type DocumentBlock, isNamed, temporaryId } from './document.ts';

const wordsOf = (block: DocumentBlock): Inline[] =>
  block.kind === 'solid' ? [] : block.text.toInlines();

/** Tells what was changed since it was last asked, in terms of the ids that the source of the book knows. */
export class EditLog {
  #base: Document;
  /** Blocks that came back after their deletion had been told, and have another id there. */
  readonly #renamed = new Map<string, string>();
  readonly #deleted = new Set<string>();

  constructor(document: Document) {
    this.#base = document;
  }

  /** In an order in which they can be carried out one by one. */
  take(document: Document): BookEdit[] {
    const base = this.#base;
    if (base.blocks === document.blocks) return [];
    this.#base = document;
    const before = new Map(base.blocks.map((block) => [block.id, block]));
    const edits: BookEdit[] = [];
    /** The latest block at every depth: that at the depth above is the parent. */
    const latest: (string | undefined)[] = [];
    let section = -1;
    for (const block of document.blocks) {
      while (section < block.section)
        latest[0] = document.frame.sections[++section]?.headingId ?? latest[0];
      latest.length = block.depth + 1;
      if (!isNamed(block.id)) continue;
      const was = before.get(block.id);
      if (was) this.#compare(was, block, edits);
      else if (block.kind !== 'solid' && block.kind !== 'callout') {
        if (this.#deleted.delete(block.id)) this.#renamed.set(block.id, temporaryId());
        edits.push({
          type: 'insert',
          id: this.#nameOf(block.id),
          after: latest[block.depth] ?? null,
          parent: latest[block.depth - 1] ?? null,
          kind: block.kind,
          inlines: wordsOf(block),
          ...(block.checked !== undefined && { checked: block.checked }),
        });
      }
      latest[block.depth] = this.#nameOf(block.id);
    }
    const present = new Set(document.blocks.map(({ id }) => id));
    // What is inside goes before what it is in.
    for (const block of base.blocks.toReversed()) {
      if (present.has(block.id) || !isNamed(block.id)) continue;
      edits.push({ type: 'delete', id: this.#nameOf(block.id), base: wordsOf(block) });
      this.#deleted.add(block.id);
    }
    return edits;
  }

  #nameOf(id: string): string {
    return this.#renamed.get(id) ?? id;
  }

  #compare(was: DocumentBlock, block: DocumentBlock, edits: BookEdit[]): void {
    if (was === block) return;
    const id = this.#nameOf(block.id);
    const told = was.kind === block.kind ? was.checked : false;
    if (was.kind !== block.kind && isTextKind(was.kind) && isTextKind(block.kind))
      edits.push({ type: 'kind', id, base: was.kind, kind: block.kind });
    if (block.checked !== undefined && block.checked !== told)
      edits.push({ type: 'tick', id, checked: block.checked });
    if (was.kind !== 'solid' && block.kind !== 'solid' && !was.text.equals(block.text))
      edits.push({ type: 'text', id, base: wordsOf(was), inlines: wordsOf(block) });
  }
}

const isTextKind = (kind: DocumentBlock['kind']) => kind !== 'solid' && kind !== 'callout';
