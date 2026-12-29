/**
 * Where a change happened: the part of the document a transaction (or several) touched,
 * widened to whole blocks of the page, so the work after a change (decorations, the normalizer,
 * block ids, what a screen reader hears) looks at those blocks instead of the whole page.
 *
 * Every step counts, including the ones whose step map is empty (a block's attribute set, a mark
 * added), which move nothing but still change a block.
 *
 * Pure: ProseMirror only.
 */
import type { Node } from 'prosemirror-model';
import type { Step, Transform } from 'prosemirror-transform';
import { childIndexAt, nodesIn, posOf, docContainer, isContainer } from './blocks';
import { changesIn, placeOf } from './together';

/** Positions a step touched in the document it made, for the steps whose map says nothing (attributes, marks). */
function quietRange(step: Step, size: number): [number, number] {
	let from = Infinity;
	let to = -Infinity;
	for (const change of changesIn(step)) {
		const place = placeOf(change);
		// A step that names no place (the document's own attributes): all of it.
		if (!place) return [0, size];
		from = Math.min(from, place.from);
		to = Math.max(to, place.to);
	}
	return [from, to];
}

/** The range (in the last transform's document) that these transforms changed, or null when none changed anything. */
export function changedRange(trs: readonly Transform[]): { from: number; to: number } | null {
	let from = Infinity;
	let to = -Infinity;
	for (const tr of trs) {
		tr.steps.forEach((step, i) => {
			const map = tr.mapping.maps[i];
			if (from <= to) {
				from = map.map(from, -1);
				to = map.map(to, 1);
			}
			let moved = false;
			map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
				moved = true;
				from = Math.min(from, newStart);
				to = Math.max(to, newEnd);
			});
			if (!moved) {
				const r = quietRange(step, tr.docs[i + 1]?.content.size ?? tr.doc.content.size);
				from = Math.min(from, r[0]);
				to = Math.max(to, r[1]);
			}
		});
	}
	if (from > to) return null;
	const size = trs[trs.length - 1].doc.content.size;
	return { from: Math.max(0, Math.min(from, size)), to: Math.max(0, Math.min(to, size)) };
}

/**
 * The page's blocks a range touches, with the block on each side when it starts or ends between
 * two (a block deleted there changes what's next to them): the first and last index, and where
 * the first starts and the last ends.
 */
export type Span = { first: number; last: number; from: number; to: number };

export function spanOf(doc: Node, from: number, to: number): Span | null {
	if (!doc.childCount) return null;
	const size = doc.content.size;
	const first = Math.min(childIndexAt(doc, Math.max(0, from - 1)), doc.childCount - 1);
	const last = Math.max(first, Math.min(childIndexAt(doc, Math.min(size - 1, to)), doc.childCount - 1));
	return spanFrom(doc, first, last);
}

/** The span of the page's blocks `first` to `last`. */
export function spanFrom(doc: Node, first: number, last: number): Span {
	const c = docContainer(doc);
	return { first, last, from: posOf(c, first), to: posOf(c, last + 1) };
}

/** The page's blocks these transforms touched (in the last one's document), or null when nothing changed. */
export function changedSpan(trs: readonly Transform[]): Span | null {
	const range = changedRange(trs);
	return range && spanOf(trs[trs.length - 1].doc, range.from, range.to);
}

/** Every block in the span, in every container in it (a quote's lines too), in document order: its start and node. */
export function blocksInSpan(doc: Node, span: { from: number; to: number }): { pos: number; node: Node }[] {
	const out: { pos: number; node: Node }[] = [];
	const visit = (parent: Node, start: number) => {
		parent.forEach((node, offset) => {
			const pos = start + offset;
			out.push({ pos, node });
			if (isContainer(node)) visit(node, pos + 1);
		});
	};
	nodesIn(doc, span.from, span.to, (node, pos, parent) => {
		if (parent !== doc) return false;
		if (pos < span.from || pos + node.nodeSize > span.to) return false;
		out.push({ pos, node });
		if (isContainer(node)) visit(node, pos + 1);
		return false;
	});
	return out;
}
