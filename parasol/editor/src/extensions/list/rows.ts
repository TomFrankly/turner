/**
 * List rows as nodes: what a row is, its depth and kind, and the helpers other features use to
 * keep rows' depths right when blocks move, paste or go (block commands, clipboard, box select).
 * The depth logic itself is pure, in model/flat.ts.
 */
import type { Node as PMNode, ResolvedPos } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { blockPos, blockStarts, childIndexAt, containerAt, containerAtPos, containers, docContainer, isBlockNode, isContainer, posOf, siblings, type Container } from '../../model/blocks';
import { depthOf, isChildless, nests, withDepth } from '../../model/depth';
import { childrenToOutdent, listChildren, listOrdinals, rebaseDepths, survivorDepths, type FlatListKind, type FlatRow } from '../../model/flat';

export type { FlatListKind } from '../../model/flat';

export function isFlatListItem(node: PMNode | null | undefined): boolean {
	return node?.type.name === 'flat_list_item';
}

/** Any block's depth (every block may nest), 0 for one that can't. */
export function flatDepth(node: PMNode): number {
	return depthOf(node);
}

export function flatKind(node: PMNode): FlatListKind {
	if (node.attrs.kind === 'ordered' || node.attrs.kind === 'todo') return node.attrs.kind;
	return 'bullet';
}

/**
 * A block as model/flat.ts sees it: a list row with its kind, or any other block at its depth (fixed
 * at 0 if it can't nest; `childless` if nothing may nest under it, a plain heading). A container's head (a toggle's summary) is no block: fixed a level above
 * 0, so nothing nests under it and the first block after it starts at 0.
 */
export const rowOf = (node: PMNode): FlatRow =>
	!isBlockNode(node)
		? { list: false, depth: -1, fixed: true }
		: isFlatListItem(node)
			? { list: true, depth: flatDepth(node), kind: flatKind(node), ...(typeof node.attrs.start === 'number' && { start: node.attrs.start }) }
			: nests(node)
				? { list: false, depth: depthOf(node), ...(isChildless(node) && { childless: true }) }
				: { list: false, depth: 0, fixed: true };
/** The children of a document (or a quote) as rows: all of them, or `from` up to `to`. */
export function rowsOf(parent: PMNode, from = 0, to = parent.childCount): FlatRow[] {
	const out: FlatRow[] = [];
	for (let i = from; i < to; i++) out.push(rowOf(parent.child(i)));
	return out;
}

/** The block at another depth (never below 0); unchanged when it can't nest. */
export const withFlatDepth = withDepth;

/** The numbered rows' labels of one container (the document when left out), with where each row is (`index` is the container's child). */
export function flatListOrdinals(doc: PMNode, c: Container = { node: doc, start: 0, depth: 0 }): { index: number; pos: number; size: number; ordinal: string; digits: number }[] {
	const starts = blockStarts(c);
	return listOrdinals(rowsOf(c.node)).map((o) => ({ ...o, pos: starts[o.index], size: c.node.child(o.index).nodeSize }));
}

/** Every numbered row's label, in the document and in every container in it (each counts on its own). */
export function allListOrdinals(doc: PMNode): { pos: number; size: number; ordinal: string; digits: number }[] {
	return containers(doc)
		.flatMap((c) => flatListOrdinals(doc, c).map(({ pos, size, ordinal, digits }) => ({ pos, size, ordinal, digits })))
		.sort((a, b) => a.pos - b.pos);
}

/**
 * The numbered rows' labels in a span of the page (whole blocks of the page, `from` to `to`), and
 * in the containers inside those blocks (a change counts again only where it can matter).
 * The page's rows count from the first block of the span, so it should start where the count starts over.
 */
export function listOrdinalsIn(doc: PMNode, from: number, to: number): { pos: number; size: number; ordinal: string; digits: number }[] {
	if (to <= from || !doc.childCount) return [];
	const page = docContainer(doc);
	const first = childIndexAt(doc, from);
	const last = childIndexAt(doc, to - 1);
	const rows: FlatRow[] = [];
	for (let i = first; i <= last; i++) rows.push(rowOf(doc.child(i)));
	const out = listOrdinals(rows).map((o) => ({ pos: posOf(page, first + o.index), size: doc.child(first + o.index).nodeSize, ordinal: o.ordinal, digits: o.digits }));
	const inner = (node: PMNode, start: number, depth: number) => {
		node.forEach((child, offset) => {
			if (child.isTextblock || child.isLeaf) return;
			const c: Container = { node: child, start: start + offset + 1, depth: depth + 1 };
			if (isContainer(child)) for (const o of flatListOrdinals(doc, c)) out.push({ pos: o.pos, size: o.size, ordinal: o.ordinal, digits: o.digits });
			inner(child, c.start, c.depth);
		});
	};
	for (let i = first, pos = posOf(page, first); i <= last; pos += doc.child(i).nodeSize, i++) {
		const child = doc.child(i);
		if (child.isTextblock || child.isLeaf) continue;
		const c: Container = { node: child, start: pos + 1, depth: 1 };
		if (isContainer(child)) for (const o of flatListOrdinals(doc, c)) out.push({ pos: o.pos, size: o.size, ordinal: o.ordinal, digits: o.digits });
		inner(child, c.start, 1);
	}
	return out;
}

/** True when the page's count of numbered rows starts over after this block: any block at the top that isn't a numbered row. */
export const countsRestartAfter = (node: PMNode): boolean => {
	const row = rowOf(node);
	return row.depth === 0 && !(row.list && row.kind === 'ordered');
};

/**
 * The block a position is in, as a row of its container (the document, or a quote): the
 * container, where its content starts, the block's index there and its start. Null at the top.
 * Every list command works through this, so lists in a quote work as they do outside.
 */
export function rowContext($pos: ResolvedPos): { container: PMNode; start: number; index: number; node: PMNode; pos: number } | null {
	let d = $pos.depth;
	while (d > 0 && !$pos.node(d).isTextblock) d--;
	if (d < 1) return null;
	return { container: $pos.node(d - 1), start: $pos.start(d - 1), index: $pos.index(d - 1), node: $pos.node(d), pos: $pos.before(d) };
}

/** Where each child of a container starts, in the document. */
export const childStarts = (container: PMNode, start: number): number[] => siblings(container).map((p) => p + start);

/** The index just past the block at `index` and the blocks nested under it. */
export function groupEnd(doc: PMNode, index: number): number {
	const { depth } = rowOf(doc.child(index));
	let end = index + 1;
	while (end < doc.childCount && rowOf(doc.child(end)).depth > depth) end++;
	return end;
}

/** Blocks (a copy, a paste) moved so the shallowest starts at depth 0. A child that was one level deeper stays one level deeper. */
export function rebaseFlatListDepths(nodes: PMNode[]): PMNode[] {
	const depths = rebaseDepths(nodes.map(rowOf));
	return nodes.map((node, k) => withDepth(node, depths[k]));
}

/**
 * The blocks nested under the block at `parentPos` (in the document or a quote), with the depth
 * each takes when that block loses its depth (it becomes one that can't nest, or goes).
 */
export function collectChildrenToOutdent(doc: PMNode, parentPos: number, parentNode: PMNode): Array<{ originalPos: number; newDepth: number }> {
	const $at = doc.resolve(parentPos);
	const container = $at.parent;
	const index = $at.index();
	if (container.maybeChild(index) !== parentNode) return [];
	return childrenToOutdent(rowsOf(container, index, groupEnd(container, index)), 0).map((c) => ({ originalPos: $at.start() + blockPos(container, index + c.index), newDepth: c.depth }));
}

export function applyChildOutdenting(tr: Transaction, children: Array<{ originalPos: number; newDepth: number }>, mapFrom = 0): void {
	for (const child of children) {
		const mapped = tr.mapping.slice(mapFrom).map(child.originalPos);
		const node = tr.doc.nodeAt(mapped);
		if (node && nests(node)) tr.setNodeMarkup(mapped, undefined, { ...node.attrs, depth: child.newDepth });
	}
}

/**
 * A markdown shortcut (or the `/` menu) turned the block at `posInside` into another, or wrapped
 * it in a quote. The block that took its place keeps its depth when it can nest (a quote takes
 * it, its line goes to 0), so the blocks nested under it stay; when it can't, they move up a level
 * for each it had.
 */
export function outdentWhenLeavingFlatList(tr: Transaction, doc: PMNode, posInside: number): void {
	const $pos = doc.resolve(posInside);
	if ($pos.depth < 1) return;
	const old = $pos.parent;
	const depth = flatDepth(old);
	if (!depth) return;
	const at = tr.mapping.map($pos.before(), -1);
	const now = tr.doc.nodeAt(at);
	if (now && nests(now)) {
		if (flatDepth(now) !== depth) tr.setNodeMarkup(at, undefined, { ...now.attrs, depth });
		const inner = !now.isTextblock && now.firstChild;
		if (inner && nests(inner) && flatDepth(inner)) tr.setNodeMarkup(at + 1, undefined, { ...inner.attrs, depth: 0 });
		return;
	}
	applyChildOutdenting(tr, collectChildrenToOutdent(doc, $pos.before(), old));
}

/** Block starts grouped by the container each is a block of. */
function byContainer(doc: PMNode, positions: Iterable<number>): { container: Container; positions: number[] }[] {
	const groups = new Map<number, { container: Container; positions: number[] }>();
	for (const pos of positions) {
		if (pos < 0 || pos > doc.content.size) continue;
		const container = containerAtPos(doc, pos);
		const group = groups.get(container.start) ?? { container, positions: [] };
		group.positions.push(pos);
		groups.set(container.start, group);
	}
	return [...groups.values()];
}

/**
 * The positions of these blocks, with each block's children (the deeper blocks right under it, in
 * its container) added, so selecting a block takes what's nested under it along.
 */
export function expandWithListChildren(doc: PMNode, positions: Iterable<number>): number[] {
	const selected = new Set(positions);
	const extra: number[] = [];
	for (const { container } of byContainer(doc, selected)) {
		const starts = blockStarts(container);
		const rows = rowsOf(container.node);
		starts.forEach((pos, index) => {
			if (!selected.has(pos)) return;
			for (const child of listChildren(rows, index)) if (!selected.has(starts[child])) extra.push(starts[child]);
		});
	}
	return [...selected, ...extra].sort((a, b) => a - b);
}

/**
 * After whole blocks are deleted (`ranges`, in `doc` before the delete), a block whose parent
 * went with them moves out a level for each one gone, so it isn't left hanging deeper than
 * the row now above it; in each container the ranges were in. `mapFrom` is the step the deletes
 * began at.
 */
export function outdentSurvivingListChildren(tr: Transaction, doc: PMNode, ranges: { from: number; to: number }[], mapFrom = 0): void {
	const sorted = [...ranges].sort((a, b) => a.from - b.from);
	for (const { container } of byContainer(doc, ranges.map((r) => r.from))) {
		const starts = blockStarts(container);
		/** How far the ranges that started by the row now looked at reach, and the next range. */
		let gone = -1;
		let next = 0;
		const rows = rowsOf(container.node).map((row, i) => {
			for (; next < sorted.length && sorted[next].from <= starts[i]; next++) gone = Math.max(gone, sorted[next].to);
			return { ...row, removed: gone >= starts[i] + container.node.child(i).nodeSize };
		});
		for (const [index, depth] of survivorDepths(rows)) {
			const mapped = tr.mapping.slice(mapFrom).map(starts[index]);
			const node = tr.doc.nodeAt(mapped);
			if (!node || !nests(node)) continue;
			if (flatDepth(node) !== depth) tr.setNodeMarkup(mapped, undefined, { ...node.attrs, depth });
		}
	}
}
