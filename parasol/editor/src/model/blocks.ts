/**
 * What a block is and where it is. A **container** holds blocks: the document, and
 * any node whose spec says `container: true` (a quote, a column, a toggle; later a callout). A
 * container may start with a head that isn't a block (a toggle's summary): see `isBlockNode`.
 * A **block** is a child of a container, and every block command works on the blocks of one
 * container: moving, Tab, ordinals and depth are per container, so a quote's lines (or a column's)
 * behave as the page's do. Block code goes through these helpers, never `doc.forEach`,
 * `$pos.node(1)` or `$pos.index(0)`, so a new container type plugs in with its spec flag alone.
 *
 * A block is addressed by its start position (`Block.pos`); a set of blocks is a list of starts,
 * all in one container (`blockSet`). An index is only ever an index into one container.
 *
 * New in the restructure: `siblings` and `blockPos` were blockMove.ts's `childStarts`
 * and `blockPos`; `isEmptyDoc` was schema.ts's.
 */
import type { Attrs, Node, NodeType, ResolvedPos } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import type { Transform } from 'prosemirror-transform';
import { setBlockType } from 'prosemirror-commands';

declare module 'prosemirror-model' {
	interface NodeSpec {
		/** Its children are blocks that block commands act on, as the page's are (a quote, a column, a callout). */
		container?: boolean;
	}
}

/**
 * What every block carries (the extensions' `blockAttrs`: its colour), the id aside (block-ids gives
 * it back), to keep when a block changes type: Turn into, and the Markdown shortcuts (`# `, `- `, ```).
 */
export function keptBlockAttrs(node: Node): Record<string, unknown> {
	const all = (node.type.schema.cached.blockAttrDefaults ?? {}) as Record<string, unknown>;
	return Object.fromEntries(Object.keys(all).filter((k) => k !== 'id' && k in node.attrs).map((k) => [k, node.attrs[k]]));
}

/**
 * `setBlockType` over a range that keeps every word: before a block becomes code, which holds only
 * text, a mention in it becomes its name (`leafText`). Line breaks and new lines become each other
 * by themselves (the hard break's `linebreakReplacement`).
 */
export function turnBlocks(tr: Transform, from: number, to: number, type: NodeType, attrs: Attrs | ((node: Node) => Attrs)): Transform {
	const steps = tr.steps.length;
	if (type.spec.code) {
		const spelled: { pos: number; end: number; text: string }[] = [];
		tr.doc.nodesBetween(from, to, (block, at) => {
			if (!block.isTextblock) return true;
			block.forEach((leaf, offset) => {
				const text = leaf.isText ? '' : (leaf.type.spec.leafText?.(leaf) ?? '');
				if (text) spelled.push({ pos: at + 1 + offset, end: at + 1 + offset + leaf.nodeSize, text });
			});
			return false;
		});
		const { schema } = tr.doc.type;
		for (const s of spelled.reverse()) tr.replaceWith(s.pos, s.end, schema.text(s.text));
	}
	const moved = tr.mapping.slice(steps);
	return tr.setBlockType(moved.map(from, -1), moved.map(to), type, attrs);
}

/**
 * prosemirror-commands' `setBlockType`, keeping what every block carries (`keptBlockAttrs`: its
 * colour, depth and an app's own `blockAttrs`) as Turn into does: the ⌘⌥ digit keys, the
 * `/` menu's Text and headings, and Backspace that makes a heading or code block text again.
 */
export const setBlockKeeping =
	(type: NodeType, attrs: Attrs | null = null): Command =>
	(state, dispatch) => {
		if (!setBlockType(type, attrs)(state)) return false;
		if (dispatch) {
			const tr = state.tr;
			for (const { $from, $to } of [...state.selection.ranges].reverse()) turnBlocks(tr, $from.pos, $to.pos, type, (node) => ({ ...keptBlockAttrs(node), ...attrs }));
			dispatch(tr.scrollIntoView());
		}
		return true;
	};

// ── Containers ──────────────────────────────────────────────────────────────────────────────

/** True when nodes of this type hold blocks: the document's type, or a spec with `container: true`. */
export const typeIsContainer = (type: NodeType): boolean => type === type.schema.topNodeType || !!type.spec.container;

/** True when this node holds blocks (the document, a quote, …). */
export const isContainer = (node: Node | null | undefined): boolean => !!node && typeIsContainer(node.type);

/**
 * True when the node is a block: in the `block` group. A container's child that isn't one is its
 * head (a toggle's summary): part of the container block itself, never a block of its own,
 * so block commands, grips and boxes pass over it, and a caret in it is in the container block.
 */
export const isBlockNode = (node: Node | null | undefined): boolean => !!node && (node.type.spec.group ?? '').split(' ').includes('block');

/**
 * A container where it is: its node, where its content starts in the document, and its depth
 * (the resolved depth of the node: 0 for the document).
 */
export type Container = { node: Node; start: number; depth: number };

/** The document as a container. */
export const docContainer = (doc: Node): Container => ({ node: doc, start: 0, depth: 0 });

/** The innermost container holding `$pos`: the one whose block the position is in, or between the blocks of. */
export function containerAt($pos: ResolvedPos): Container {
	for (let d = $pos.depth; d > 0; d--) {
		const node = $pos.node(d);
		// In a container's head (a toggle's summary), the container block is the block: look further out.
		if (d < $pos.depth && !isBlockNode($pos.node(d + 1))) continue;
		if (isContainer(node)) return { node, start: $pos.start(d), depth: d };
	}
	return docContainer($pos.doc);
}

/** The container holding `c` (the next one out), or null for the document. */
export function outerContainer(doc: Node, c: Container): Container | null {
	return c.depth === 0 ? null : containerAt(doc.resolve(c.start - 1));
}

/** True when `$pos` is inside the container (or between its blocks). */
export const holds = (c: Container, $pos: ResolvedPos): boolean => $pos.depth >= c.depth && $pos.start(c.depth) === c.start;

/** Every container in the document: the document, then each in document order. */
export function containers(doc: Node): Container[] {
	const out: Container[] = [docContainer(doc)];
	// Depths counted on the way down (not `doc.resolve`, which walks a long page's blocks for each one).
	const visit = (parent: Node, start: number, depth: number) => {
		parent.forEach((node, offset) => {
			if (node.isTextblock || node.isLeaf) return;
			const inner = start + offset + 1;
			if (isContainer(node)) out.push({ node, start: inner, depth: depth + 1 });
			visit(node, inner, depth + 1);
		});
	};
	visit(doc, 0, 0);
	return out;
}

// ── Blocks ──────────────────────────────────────────────────────────────────────────────────

/** A block where it is: its container, its index there, the node and its start. */
export type Block = { container: Container; index: number; node: Node; pos: number };

/**
 * The block index: where each child of a node starts, relative to its content, kept per
 * node. Nodes never change, so an index is right for as long as its node lives: a quote or a page
 * no change touched keeps its own, and a changed page's is made once, the first time something asks,
 * instead of every `posOf` counting the blocks before it.
 */
const starts = new WeakMap<Node, Int32Array>();
export function startsOf(parent: Node): Int32Array {
	let out = starts.get(parent);
	if (!out) {
		out = new Int32Array(parent.childCount + 1);
		let pos = 0;
		for (let i = 0; i < parent.childCount; i++) {
			out[i] = pos;
			pos += parent.child(i).nodeSize;
		}
		out[parent.childCount] = pos;
		starts.set(parent, out);
	}
	return out;
}

/** Where each child of `parent` starts, relative to the start of its content. */
export function siblings(parent: Node): number[] {
	return Array.from(startsOf(parent).subarray(0, parent.childCount));
}

/** Where child `index` of `parent` starts, relative to its content (its content's end for `childCount`). */
export function blockPos(parent: Node, index: number): number {
	return index <= 0 ? 0 : startsOf(parent)[Math.min(index, parent.childCount)];
}

/** The index of the child of `parent` that holds `offset` (relative to its content), by binary search; `childCount` past the end. */
export function childIndexAt(parent: Node, offset: number): number {
	const s = startsOf(parent);
	let lo = 0;
	let hi = parent.childCount;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (s[mid + 1] <= offset) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/** `doc.nodeAt(pos)`, without counting through every block before it: for a look at each of many places. */
export function nodeAt(doc: Node, pos: number): Node | null {
	const i = childIndexAt(doc, pos);
	const at = pos - startsOf(doc)[i];
	// Off the page: ProseMirror's answer (or its error).
	if (i >= doc.childCount || at < 0) return doc.nodeAt(pos);
	return at ? doc.child(i).nodeAt(at - 1) : doc.child(i);
}

/** `doc.nodesBetween(from, to, visit)`, starting at the block `from` is in: ProseMirror's own counts its way there through every block before it. */
export function nodesIn(doc: Node, from: number, to: number, visit: (node: Node, pos: number, parent: Node | null, index: number) => boolean | void): void {
	const s = startsOf(doc);
	for (let i = childIndexAt(doc, from); i < doc.childCount && s[i] < to; i++) {
		const child = doc.child(i);
		if (visit(child, s[i], doc, i) === false || !child.content.size) continue;
		const start = s[i] + 1;
		child.nodesBetween(Math.max(0, from - start), Math.min(child.content.size, to - start), visit, start);
	}
}

/** Where child `index` of the container starts in the document (where its content ends for `childCount`). */
export const posOf = (c: Container, index: number): number => c.start + blockPos(c.node, index);

/** Where each block of the container starts in the document. */
export const blockStarts = (c: Container): number[] => {
	const s = startsOf(c.node);
	const out = new Array<number>(c.node.childCount);
	for (let i = 0; i < out.length; i++) out[i] = s[i] + c.start;
	return out;
};

/** The container's blocks. */
export function blocksOf(c: Container): Block[] {
	const out: Block[] = [];
	c.node.forEach((node, offset, index) => isBlockNode(node) && out.push({ container: c, index, node, pos: c.start + offset }));
	return out;
}

/** The index of a container's first block: past its head (a toggle's summary), if it has one. */
export function firstBlockIndex(c: Container): number {
	let i = 0;
	while (i < c.node.childCount && !isBlockNode(c.node.child(i))) i++;
	return i;
}

/** Child `index` of the container as a block, or null outside it (or on its head). */
export function blockIn(c: Container, index: number): Block | null {
	if (index < 0 || index >= c.node.childCount) return null;
	const node = c.node.child(index);
	if (!isBlockNode(node)) return null;
	return { container: c, index, node, pos: posOf(c, index) };
}

/** The block `$pos` is in, in its innermost container; between two blocks, the one after it. Null at a container's end. */
export function blockAt($pos: ResolvedPos): Block | null {
	const container = containerAt($pos);
	return blockIn(container, $pos.index(container.depth));
}

/** `containerAt` for a place given by its position: between two of the page's own blocks, as most are, without counting through the ones before it. */
export function containerAtPos(doc: Node, pos: number): Container {
	return startsOf(doc)[childIndexAt(doc, pos)] === pos ? docContainer(doc) : containerAt(doc.resolve(pos));
}

/** The block that starts at `pos` (a block start, as box selection and the block menu keep them), or null. */
export function blockOf(doc: Node, pos: number): Block | null {
	if (pos < 0 || pos >= doc.content.size) return null;
	// One of the page's own, as most are: found without counting through the blocks before it.
	const i = childIndexAt(doc, pos);
	if (startsOf(doc)[i] === pos) return blockIn(docContainer(doc), i);
	const $pos = doc.resolve(pos);
	if (!isContainer($pos.parent)) return null;
	const block = blockIn({ node: $pos.parent, start: $pos.start(), depth: $pos.depth }, $pos.index());
	return block && block.pos === pos ? block : null;
}

/** The nodes at these positions (block starts), skipping any that isn't one. */
export const nodesAt = (doc: Node, positions: Iterable<number>): Node[] =>
	[...positions].flatMap((p): Node[] => {
		const n = nodeAt(doc, p);
		return n ? [n] : [];
	});

/** The block holding the selection's start (the selected block, for a node selection of one); at a container's end, its last block. */
export function selectionBlock($from: ResolvedPos): Block | null {
	const block = blockAt($from);
	if (block) return block;
	const c = containerAt($from);
	return blockIn(c, c.node.childCount - 1);
}

/** Where a block put after the one `$pos` is in goes: past that block, or `$pos` itself between blocks. */
export function afterBlock($pos: ResolvedPos): number {
	const c = containerAt($pos);
	return $pos.depth === c.depth ? $pos.pos : $pos.after(c.depth + 1);
}

/**
 * Block starts as one set in one container: the container of the first (in document order) and
 * the sorted, distinct indices of those that are its blocks. Null when none is a block start.
 */
export function blockSet(doc: Node, positions: Iterable<number>): { container: Container; indices: number[] } | null {
	const blocks = [...new Set(positions)].sort((a, b) => a - b).flatMap((p): Block[] => {
		const b = blockOf(doc, p);
		return b ? [b] : [];
	});
	if (!blocks.length) return null;
	const container = blocks[0].container;
	return { container, indices: blocks.filter((b) => b.container.start === container.start).map((b) => b.index) };
}

/**
 * The blocks a range runs across, in the innermost container holding both ends: the container
 * and the first and last index (inclusive). A range ending at the very start of a block doesn't
 * take that block. Null in an empty container.
 */
export function blockRange($from: ResolvedPos, $to: ResolvedPos): { container: Container; first: number; last: number } | null {
	let c: Container | null = containerAt($from);
	while (c && !holds(c, $to)) c = outerContainer($from.doc, c);
	if (!c || firstBlockIndex(c) >= c.node.childCount) return null;
	const first = Math.max(firstBlockIndex(c), Math.min($from.index(c.depth), c.node.childCount - 1));
	let last = Math.max(first, Math.min($to.index(c.depth), c.node.childCount - 1));
	if (last > first && $to.pos <= posOf(c, last) + ($to.depth - c.depth)) last--;
	return { container: c, first, last };
}

// ── Changing blocks ─────────────────────────────────────────────────────────────────────────

/**
 * Deletes these whole blocks of the container (`ranges` in `tr.doc`); when that is every block it
 * has, it keeps one empty paragraph instead (a page, a quote, a column alike).
 */
export function deleteBlockRanges(tr: Transform, c: Container, ranges: { from: number; to: number }[]): void {
	const covered = ranges.reduce((n, r) => n + (r.to - r.from), 0);
	if (covered >= c.node.content.size) {
		const blank = (c.node.type.schema.nodes.paragraph ?? c.node.type.contentMatch.defaultType!).create();
		tr.replaceWith(c.start, c.start + c.node.content.size, blank);
		return;
	}
	for (const r of [...ranges].sort((a, b) => b.from - a.from)) tr.delete(r.from, r.to);
}

/** True if there is nothing in it worth keeping. */
export const isEmptyDoc = (doc: { childCount: number; firstChild: { type: { name: string }; content: { size: number } } | null }): boolean =>
	doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph' && doc.firstChild.content.size === 0;

/** What the editor says when something pasted in a cell couldn't stay there. */
export const underTable = (picture: boolean, several = false): string => `A table cell holds only text, so ${several ? 'the images went' : picture ? 'the image went' : 'the rest went'} under the table.`;
