import { type Mark, type Node, type Schema } from '@parasolui/editor';
import type { Block, Book, Inline, InlineStyle } from '@turner/core';
import type { TextPosition } from '@turner/typeset/carets';
import {
  type Document,
  type DocumentBlock,
  type SolidBlock,
  type TextBlock,
  temporaryId,
} from '../document.ts';
import { RichText } from '../rich-text.ts';

const MARKS: Record<InlineStyle, string> = {
  bold: 'strong',
  italic: 'em',
  underline: 'underline',
  strikethrough: 'strikethrough',
  code: 'code',
  smallcaps: 'smallcaps',
  superscript: 'superscript',
  highlight: 'highlight',
};
const STYLES = new Map(Object.entries(MARKS).map(([style, mark]) => [mark, style as InlineStyle]));
export const markOf = (style: InlineStyle): string => MARKS[style];
export const styleOf = (mark: string): InlineStyle | undefined => STYLES.get(mark);

/** What the kit takes for an id. */
const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Addresses that can be saved, and the longest one. */
const SAVED_LINK = /^(https?|mailto):/i;
const LONGEST_LINK = 2000;

/** Where every block of an editor's document is, by its id there. */
interface Places {
  readonly byId: ReadonlyMap<string, { at: number; node: Node }>;
}

/**
 * Between a book's text as it is set and saved and the document of the editor: one top-level node for each block, under
 * the same id. Offsets agree but for what the caret passes over whole, which is one step in the editor and as long as
 * its text in the book.
 */
export class Bridge {
  readonly #schema: Schema;
  readonly #frame: Book;
  readonly #solids = new Map<string, SolidBlock>();
  readonly #shells = new Map<string, Pick<TextBlock, 'shell' | 'kind'>>();
  /** The book had these addresses, though they could not be given to a new link. */
  readonly #oddLinks = new Set<string>();
  readonly #aliases = new Map<string, string>();
  readonly #ids = new Map<string, string>();
  readonly #nodes = new WeakMap<DocumentBlock, Node>();
  readonly #blocks = new WeakMap<Node, { section: number; block: DocumentBlock }>();
  readonly #documents = new WeakMap<Node, Document>();
  readonly #places = new WeakMap<Node, Places>();

  constructor(schema: Schema, document: Document) {
    this.#schema = schema;
    this.#frame = document.frame;
    for (const block of document.blocks) {
      if (block.kind === 'solid') {
        this.#solids.set(block.id, block);
        continue;
      }
      if (block.shell) this.#shells.set(block.id, { kind: block.kind, shell: block.shell });
      for (const { link } of block.text.toInlines())
        if (link !== undefined && !isSavable(link)) this.#oddLinks.add(link);
    }
  }

  // From the book to the editor.

  nodeOf(document: Document): Node {
    const nodes: Node[] = [];
    let section = 0;
    for (const block of document.blocks) {
      while (section < block.section) nodes.push(this.#chapter(++section));
      nodes.push(this.#nodeOfBlock(block));
    }
    while (section < this.#frame.sections.length - 1) nodes.push(this.#chapter(++section));
    return this.#schema.topNodeType.create(null, nodes);
  }

  readonly #chapters: Node[] = [];
  #chapter(section: number): Node {
    const id = `chapter-${section}`;
    return (this.#chapters[section] ??= this.#schema.nodes.chapter!.create({ id, section }));
  }

  #nodeOfBlock(block: DocumentBlock): Node {
    const known = this.#nodes.get(block);
    if (known) return known;
    const { nodes } = this.#schema;
    const { kind, depth, checked = false, start = null } = block;
    const place = { id: this.#aliasOf(block.id), depth };
    let node: Node;
    if (kind === 'solid') node = nodes.solid!.create({ ...place, name: nameOf(block.block) });
    else {
      const content = this.contentOf(block.text);
      if (kind === 'bullet' || kind === 'number' || kind === 'todo') {
        const row = { ...place, kind: kind === 'number' ? 'ordered' : kind, checked, start };
        node = nodes.flat_list_item!.create(row, content);
      } else if (kind === 'paragraph' || kind === 'quote' || kind === 'callout')
        node = nodes[kind]!.create(place, content);
      else node = nodes.heading!.create({ ...place, level: Number(kind.slice(-1)) }, content);
    }
    this.#nodes.set(block, node);
    this.#blocks.set(node, { section: block.section, block });
    return node;
  }

  contentOf(text: RichText): Node[] {
    const { schema } = this;
    const content: Node[] = [];
    for (const run of text.toInlines()) {
      const { text: words, styles = [], link, equation, atom, break: lineBreak } = run;
      const marks: Mark[] = styles.map((style) => schema.marks[MARKS[style]]!.create());
      if (link !== undefined) marks.push(schema.marks.link!.create({ href: link }));
      if (atom || equation !== undefined) {
        const { break: _, ...sealed } = run;
        if (words) content.push(schema.nodes.sealed!.create({ run: sealed }));
      } else
        words.split('\n').forEach((line, i) => {
          if (i > 0) content.push(schema.nodes.hard_break!.create());
          if (line) content.push(schema.text(line, marks));
        });
      if (lineBreak) content.push(schema.nodes.hard_break!.create());
    }
    return content;
  }

  get schema(): Schema {
    return this.#schema;
  }

  #aliasOf(id: string): string {
    if (PLAIN_ID.test(id)) return id;
    let alias = this.#aliases.get(id);
    if (!alias) {
      alias = `alias-${this.#aliases.size}`;
      this.#aliases.set(id, alias);
      this.#ids.set(alias, id);
    }
    return alias;
  }

  #idOf(node: Node): string | null {
    const alias = node.attrs.id as string | null;
    return alias === null ? null : (this.#ids.get(alias) ?? alias);
  }

  // From the editor to the book.

  documentOf(doc: Node): Document {
    let document = this.#documents.get(doc);
    if (!document) {
      const blocks: DocumentBlock[] = [];
      let section = 0;
      doc.forEach((node) => {
        if (node.type.name === 'chapter') section = Number(node.attrs.section);
        else {
          const block = this.#blockOf(node, section);
          if (block) blocks.push(block);
        }
      });
      document = { blocks, frame: this.#frame };
      this.#documents.set(doc, document);
    }
    return document;
  }

  #blockOf(node: Node, section: number): DocumentBlock | null {
    const known = this.#blocks.get(node);
    if (known?.section === section) return known.block;
    const block = this.#readBlock(node, section);
    if (block) this.#blocks.set(node, { section, block });
    return block;
  }

  #readBlock(node: Node, section: number): DocumentBlock | null {
    const id = this.#idOf(node);
    const { depth, checked, start } = node.attrs;
    const { name } = node.type;
    if (name === 'solid') {
      const solid = id === null ? undefined : this.#solids.get(id);
      return solid ? { ...solid, section } : null;
    }
    const { text, clean } = this.textOf(node);
    const place = { id: id ?? temporaryId(), section, depth: Number(depth ?? 0), text };
    const kind = this.kindOf(node);
    const own = this.#shells.get(place.id);
    const block: TextBlock = {
      ...place,
      kind,
      ...(own?.kind === kind && { shell: own.shell }),
      ...(kind === 'todo' && { checked: Boolean(checked) }),
      ...(kind === 'number' && typeof start === 'number' && { start }),
    };
    // Otherwise a node is made again that says no more than what is kept.
    if (clean && name !== 'code_block') this.#nodes.set(block, node);
    return block;
  }

  kindOf(node: Node): TextBlock['kind'] {
    const { type, attrs } = node;
    switch (type.name) {
      case 'heading':
        return `heading${Math.min(3, Math.max(1, Number(attrs.level))) as 1 | 2 | 3}`;
      case 'flat_list_item':
        return attrs.kind === 'ordered' ? 'number' : attrs.kind === 'todo' ? 'todo' : 'bullet';
      case 'quote':
      case 'callout':
        return type.name;
    }
    return 'paragraph';
  }

  /** The text of a node, and whether nothing was left out of it that cannot be saved. */
  textOf(node: Node): { text: RichText; clean: boolean } {
    const runs: Inline[] = [];
    let clean = true;
    const isCode = node.type.name === 'code_block';
    const endLine = () => {
      const last = runs.at(-1);
      if (last && !last.break) runs[runs.length - 1] = { ...last, break: true };
      else runs.push({ text: '', break: true });
    };
    node.forEach((child) => {
      if (child.type.name === 'hard_break') return endLine();
      if (child.type.name === 'sealed') return void runs.push(child.attrs.run as Inline);
      if (!child.isText) return;
      const styles: InlineStyle[] = isCode ? ['code'] : [];
      let link: string | undefined;
      for (const { type, attrs } of child.marks) {
        const style = STYLES.get(type.name);
        if (style) styles.push(style);
        if (type.name !== 'link') continue;
        const href = String(attrs.href);
        if (isSavable(href) || this.#oddLinks.has(href)) link = href;
        else clean = false;
      }
      child.text!.split('\n').forEach((text, i) => {
        if (i > 0) endLine();
        if (text) runs.push({ text, ...(styles.length > 0 && { styles }), ...(link && { link }) });
      });
    });
    return { text: RichText.of(runs), clean };
  }

  // Places in the text.

  /** Where a place in the text of the book is in a document of the editor; null if that has no such block. */
  positionIn(doc: Node, { block, offset }: TextPosition): number | null {
    const place = this.#placesIn(doc).byId.get(this.#aliasOf(block));
    if (!place) return null;
    let [at, left] = [place.at + 1, offset];
    for (let i = 0; i < place.node.childCount && left > 0; i++) {
      const child = place.node.child(i);
      const length = lengthOf(child);
      if (left < length) return at + (child.isText ? left : 0);
      left -= length;
      at += child.nodeSize;
    }
    return at;
  }

  placeOf(doc: Node, position: number): TextPosition | null {
    const $at = doc.resolve(position);
    if ($at.depth !== 1 || !$at.parent.isTextblock) return null;
    const block = this.#blockOf($at.parent, this.#sectionAt(doc, $at.index(0)));
    if (!block) return null;
    let [offset, left] = [0, $at.parentOffset];
    for (let i = 0; i < $at.parent.childCount && left > 0; i++) {
      const child = $at.parent.child(i);
      offset += child.isText ? Math.min(left, child.nodeSize) : lengthOf(child);
      left -= child.nodeSize;
    }
    return { block: block.id, offset };
  }

  #sectionAt(doc: Node, index: number): number {
    const known = this.#blocks.get(doc.child(index));
    if (known) return known.section;
    for (let i = index; i >= 0; i--)
      if (doc.child(i).type.name === 'chapter') return Number(doc.child(i).attrs.section);
    return 0;
  }

  #placesIn(doc: Node): Places {
    let places = this.#places.get(doc);
    if (!places) {
      const byId = new Map<string, { at: number; node: Node }>();
      doc.forEach((node, at) => {
        if (node.isTextblock) byId.set(String(node.attrs.id), { at, node });
      });
      places = { byId };
      this.#places.set(doc, places);
    }
    return places;
  }
}

const isSavable = (link: string): boolean => SAVED_LINK.test(link) && link.length <= LONGEST_LINK;

const lengthOf = (child: Node): number =>
  child.type.name === 'sealed' ? (child.attrs.run as Inline).text.length : child.nodeSize;

/** What a screen reader hears of a block that cannot be written in. */
function nameOf(block: Block): string {
  return block.type === 'image' ? 'Picture' : block.type;
}
