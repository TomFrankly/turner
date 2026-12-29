/**
 * Where a paste lands decides whether the copied block type is kept.
 *
 * A list row, heading or code block keeps its type, kind and indent; the pasted text and marks
 * merge into it, and the rest of the paste follows it as blocks. An empty paragraph, or a
 * paragraph whose whole text is selected, takes the copied block type. A paragraph that still has
 * unselected text stays a paragraph. All of it in the caret's container: in a quote, the pasted
 * blocks land among the quote's lines as they would among the page's.
 *
 * Wrapped ("legacy") lists, tables, formulas and block ids aren't handled: this schema doesn't
 * have them. A row's family end is blockMove's
 * `groupEnd`.
 */
import { Fragment, Slice, type Node as PMNode } from 'prosemirror-model';
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { blockAt, containerAt, posOf } from '../../model/blocks';
import { depthOf, nests, withDepth } from '../../model/depth';
import { groupEnd, isFlatListItem, rebaseFlatListDepths } from '../list';

type Dest = { mode: 'keep'; pos: number; node: PMNode; plain: boolean } | { mode: 'yield'; pos: number; node: PMNode } | { mode: 'replace' };

/** Each run of loose inline content becomes a paragraph (the words after a picture in a line); blocks pass through. */
export function normalizePastedBlocks(nodes: PMNode[]): PMNode[] {
	const out: PMNode[] = [];
	let run: PMNode[] = [];
	const flush = () => {
		// Spaces between two blocks are the markup's own.
		if (run.some((n) => !n.isText || (out.length || run.length < nodes.length ? n.text!.trim() : n.text))) out.push(run[0].type.schema.nodes.paragraph.create(null, run));
		run = [];
	};
	for (const node of nodes) {
		if (node.isInline) run.push(node);
		else {
			flush();
			out.push(node);
		}
	}
	flush();
	return out;
}

/** A block whose text can go into a line: a line, or a quote of only one. */
const mergeable = (node: PMNode) => node.isTextblock || (node.type.name === 'blockquote' && node.childCount === 1 && node.firstChild!.isTextblock);

const inlineFragment = (node: PMNode): Fragment => (node.isTextblock ? node : node.firstChild!).content;

function plainFragment(node: PMNode): Fragment {
	const text = node.textBetween(0, node.content.size, '\n');
	return text ? Fragment.from(node.type.schema.text(text)) : Fragment.empty;
}

function destination(state: EditorState): Dest {
	const { $from, $to, from, to } = state.selection;
	if (!$from.sameParent($to)) return { mode: 'replace' };
	const block = blockAt($from);
	if (!block) return { mode: 'replace' };
	const top = block.container.depth + 1;
	for (let depth = $from.depth; depth >= top; depth--) {
		const node = $from.node(depth);
		if (node.type.name === 'code_block') return { mode: 'keep', pos: $from.before(depth), node, plain: true };
		if (node.type.name === 'heading' || isFlatListItem(node)) return { mode: 'keep', pos: $from.before(depth), node, plain: false };
	}
	if ($from.depth !== top || $from.parent.type.name !== 'paragraph') return { mode: 'replace' };
	const node = $from.parent;
	const start = $from.start(top);
	const coversAll = from <= start && to >= start + node.content.size && from < to;
	if (node.content.size === 0 || coversAll) return { mode: 'yield', pos: block.pos, node };
	return { mode: 'keep', pos: block.pos, node, plain: false };
}

/**
 * The rows after the merged one keep their depth relative to it, so they land as the
 * destination row's siblings and children (smart list paste); what follows a row
 * shallower than the merged one starts again at depth 0.
 */
function blocksAfterMerge(first: PMNode, rest: PMNode[], owner: PMNode): PMNode[] {
	if (!nests(owner) || !nests(first)) return rebaseFlatListDepths(rest);
	const base = depthOf(first);
	const dest = depthOf(owner);
	const nested: PMNode[] = [];
	let i = 0;
	for (; i < rest.length; i++) {
		const node = rest[i];
		if (!nests(node) || depthOf(node) < base) break;
		nested.push(withDepth(node, dest + (depthOf(node) - base)));
	}
	return [...nested, ...rebaseFlatListDepths(rest.slice(i))];
}

/** Puts blocks after the block starting at `pos`, in its container, past the blocks nested under it. Returns where they went. */
function insertBlocksAfter(tr: Transaction, pos: number, blocks: PMNode[]): number {
	const $pos = tr.doc.resolve(pos);
	const c = containerAt($pos);
	const index = $pos.index(c.depth);
	const at = posOf(c, index >= c.node.childCount ? c.node.childCount : groupEnd(c.node, index));
	if (blocks.length) tr.insert(at, blocks);
	return at;
}

function selectNear(tr: Transaction, pos: number) {
	try {
		tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0, Math.min(pos, tr.doc.content.size)))));
	} catch {
		/* the replacement still stands */
	}
}

function placeInBlock(tr: Transaction, pos: number, node: PMNode) {
	if (node.type.name === 'blockquote') selectNear(tr, pos + 2);
	else if (node.isTextblock) selectNear(tr, pos + 1 + node.content.size);
	else selectNear(tr, pos + node.nodeSize);
}

/** `nodes` fitted into the selection, or null when there is nothing to paste. */
export function fittedPasteTransaction(state: EditorState, nodes: PMNode[]): Transaction | null {
	const normalized = normalizePastedBlocks(nodes);
	if (!normalized.length) return null;
	const dest = destination(state);
	const tr = state.tr;

	if (dest.mode === 'yield') {
		const rebased = rebaseFlatListDepths(normalized);
		tr.replaceWith(dest.pos, dest.pos + dest.node.nodeSize, rebased);
		// The last pasted block holds the caret, at its end.
		let at = dest.pos;
		for (const node of rebased.slice(0, -1)) at += node.nodeSize;
		placeInBlock(tr, at, rebased[rebased.length - 1]);
		return tr.scrollIntoView();
	}
	if (dest.mode === 'replace') {
		tr.replaceSelection(new Slice(Fragment.from(rebaseFlatListDepths(normalized)), 0, 0));
		return tr.scrollIntoView();
	}

	const [first, ...rest] = normalized;
	if (mergeable(first)) {
		const fragment = dest.plain ? plainFragment(first) : inlineFragment(first);
		const { from, to } = state.selection;
		tr.replaceWith(from, to, fragment);
		selectNear(tr, from + fragment.size);
		insertBlocksAfter(tr, tr.mapping.map(dest.pos, -1), blocksAfterMerge(first, rest, dest.node));
		return tr.scrollIntoView();
	}

	const rebased = rebaseFlatListDepths(normalized);
	const at = insertBlocksAfter(tr, dest.pos, rebased);
	// The caret goes to the end of what was pasted.
	const size = rebased.reduce((n, node) => n + node.nodeSize, 0);
	const last = rebased[rebased.length - 1];
	placeInBlock(tr, at + size - last.nodeSize, last);
	return tr.scrollIntoView();
}

/** Pastes `nodes` fitted into the selection. False when there was nothing to paste. */
export function pasteFitted(view: EditorView, nodes: PMNode[]): boolean {
	const tr = fittedPasteTransaction(view.state, nodes);
	if (!tr) return false;
	view.dispatch(tr);
	return true;
}
