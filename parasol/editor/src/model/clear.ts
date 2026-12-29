/**
 * Taking out what a text selection covers, and nothing else, where ProseMirror's own delete can't:
 *
 *   - from a closed toggle's title to past the toggle: the blocks it hides sit inside the range, but
 *     nobody sees them selected. They stay; the rest goes, and the text after joins the title;
 *   - between containers that don't join (a toggle and a quote or a callout), where ProseMirror throws;
 *   - where its result would drop text that wasn't selected (out of a table's last cell into the empty
 *     line under it).
 *
 * Everywhere else the delete is ProseMirror's (`tr.deleteSelection()`), as in every editor built on it.
 *
 * Pure: ProseMirror only. extensions/selection-delete puts it under the keys, typing, cut and paste.
 */
import type { Node, ResolvedPos } from 'prosemirror-model';
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state';

/** Whether the container at `pos` hides its blocks (a closed toggle). */
export type Hides = (pos: number, node: Node) => boolean;

/** The end of the container whose head holds the selection's start, when it hides blocks that the selection runs over. */
function hiddenIn({ doc, selection: { $from, to } }: EditorState, hides: Hides): number | null {
	if ($from.depth < 2) return null;
	const holder = $from.node(-1);
	const end = $from.after(-1);
	return $from.index(-1) === 0 && holder.childCount > 1 && to > end - 1 && hides($from.before(-1), doc.nodeAt($from.before(-1))!) ? end : null;
}

const LEAF = '￼';
const text = (doc: Node, from: number, to: number) => doc.textBetween(from, to, null, LEAF);

/**
 * The change that takes out the selection, when ProseMirror's own would take more than it says or
 * fail; null when its own is right (or nothing across blocks is selected). The caret is left where the
 * selection started and the two lines are joined; with `split` (Enter) they stay apart, the caret at
 * the start of the second.
 */
export function clearSelection(state: EditorState, hides: Hides, split = false): Transaction | null {
	const { doc, selection } = state;
	const { from, to, $from, $to } = selection;
	if (!(selection instanceof TextSelection) || $from.parent === $to.parent) return null;
	const past = hiddenIn(state, hides);
	if (past === null) {
		try {
			const plain = state.tr.deleteSelection().doc;
			if (text(plain, 0, plain.content.size) === text(doc, 0, from) + text(doc, to, doc.content.size)) return null;
		} catch {
			/* two containers that don't join: below */
		}
	}
	const tr = state.tr;
	if (past === null) clearRange(tr, from, to);
	else {
		if (to > past) clearRange(tr, past, to);
		clearRange(tr, from, $from.end());
	}
	const end = tr.mapping.map(to);
	if (!split) joinAt(tr, from, end);
	return tr.setSelection(TextSelection.create(tr.doc, split ? end : from));
}

/** Whole blocks in the range go, the text of the ones it cuts through; the structure around them stays. */
function clearRange(tr: Transaction, from: number, to: number) {
	const cuts: { from: number; to: number; whole: boolean }[] = [];
	tr.doc.nodesBetween(from, to, (node, pos) => {
		const end = pos + node.nodeSize;
		if (node.isInline) return void cuts.push({ from: Math.max(from, pos), to: Math.min(to, end), whole: false }), false;
		if (pos < from || end > to) return true;
		cuts.push({ from: pos, to: end, whole: true });
		return false;
	});
	for (const c of cuts.reverse()) {
		if (c.whole) removeNode(tr, c.from);
		else tr.delete(c.from, c.to);
	}
}

/** The node at `pos` out of the page, or emptied where its place has to be kept (a table's cell, a toggle's title). */
function removeNode(tr: Transaction, pos: number): void {
	const node = tr.doc.nodeAt(pos)!;
	const $pos = tr.doc.resolve(pos);
	const cell = /cell|row/.test(String(node.type.spec.tableRole ?? ''));
	if (!cell && $pos.parent.canReplace($pos.index(), $pos.index() + 1)) return void tr.delete(pos, pos + node.nodeSize);
	if (node.isTextblock) {
		if (node.content.size) tr.delete(pos + 1, pos + 1 + node.content.size);
		return;
	}
	const inner: number[] = [];
	node.forEach((_child, offset) => inner.push(pos + 1 + offset));
	for (const at of inner.reverse()) removeNode(tr, at);
}

/** What's left of the line the selection ended in, onto the end of the line it started in, where the two are lines that join. */
function joinAt(tr: Transaction, at: number, end: number) {
	const $at = tr.doc.resolve(at);
	const $end = tr.doc.resolve(end);
	const line = $at.parent;
	const next = $end.parent;
	if (line === next || !line.isTextblock || !next.isTextblock || $end.depth < 1) return;
	const index = $end.index(-1);
	// Text doesn't cross the edge of a column, a callout or a cell.
	const shared = $at.sharedDepth(end);
	const edge = ($p: ResolvedPos) => {
		for (let d = shared + 1; d <= $p.depth; d++) if ($p.node(d).type.spec.isolating || $p.node(d).type.spec.tableRole) return true;
		return false;
	};
	if (edge($at) || edge($end) || line.type.spec.code !== next.type.spec.code || !$end.node(-1).canReplace(index, index + 1)) return;
	if (!line.type.validContent(line.content.append(next.content))) return;
	const from = $end.before();
	tr.delete(from, from + next.nodeSize).insert($at.end(), next.content);
}
