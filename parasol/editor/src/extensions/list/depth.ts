/**
 * Tab and Shift+Tab: the caret's block moves a level with its children; a text selection across
 * blocks moves every block in it, or none if one can't go. Works in the document and in a quote.
 * Any block that nests moves; the list's own keys take only list rows, the nest
 * extension's every other block.
 *
 * The multi-row and quote cases' logic is pure, in model/flat.ts.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { NodeSelection, type EditorState, type Transaction } from 'prosemirror-state';
import { blockPos } from '../../model/blocks';
import { nests } from '../../model/depth';
import { depthChange, rangeDepthChange } from '../../model/flat';
import { groupEnd, isFlatListItem, rowContext, rowsOf } from './rows';

type Dispatch = ((tr: Transaction) => void) | undefined;

export function indentFlatListItem(state: EditorState, dispatch?: Dispatch): boolean {
	return changeFlatListDepth(state, dispatch, 'indent');
}

export function outdentFlatListItem(state: EditorState, dispatch?: Dispatch): boolean {
	return changeFlatListDepth(state, dispatch, 'outdent');
}

/** The blocks a selection covers in one container: its first and last index there. */
function selectedRows(state: EditorState) {
	const sel = state.selection;
	const { $from, $to } = sel;
	// A selected block with no text (a page block, a picture): that block alone.
	if (sel instanceof NodeSelection && sel.node.isBlock) return { container: $from.parent, start: $from.start(), first: $from.index(), last: $from.index() };
	const first = rowContext($from);
	const last = rowContext($to);
	if (!first || !last || first.container !== last.container || first.start !== last.start) return null;
	return { container: first.container, start: first.start, first: first.index, last: last.index };
}

/** Tab or Shift+Tab when the caret (or the selection's start) is in a list row. */
export function changeFlatListDepth(state: EditorState, dispatch: Dispatch, action: 'indent' | 'outdent'): boolean {
	return changeBlockDepth(state, dispatch, action, isFlatListItem);
}

/**
 * Tab or Shift+Tab on the caret's block (with its children) or on every block a text selection
 * covers in one container, when the block the selection starts in passes `which`. False when
 * nothing can move.
 */
export function changeBlockDepth(state: EditorState, dispatch: Dispatch, action: 'indent' | 'outdent', which: (node: PMNode) => boolean = nests): boolean {
	const range = selectedRows(state);
	if (!range || !which(range.container.child(range.first))) return false;
	return changeDepthOf(state, dispatch, action, range);
}

/** The blocks `first`…`last` of a container (its content starting at `start`) a level in or out, with what's nested under them. */
export function changeDepthOf(state: EditorState, dispatch: Dispatch, action: 'indent' | 'outdent', range: { container: PMNode; start: number; first: number; last: number }): boolean {
	const { container, start, first, last } = range;
	// The rows this can turn on: the one above, these with what's nested under them, and the one after.
	const from = Math.max(0, first - 1);
	let end = last + 1;
	for (let i = first; i <= last; end = Math.max(end, i)) i = groupEnd(container, i);
	const rows = rowsOf(container, from, Math.min(container.childCount, end + 1));
	let moves: { index: number; depth: number }[] | null;
	if (first === last) {
		const change = depthChange(rows, first - from, action);
		moves = change && [{ index: first - from, depth: change.depth }, ...change.children];
	} else {
		moves = rangeDepthChange(rows, first - from, last - from, action);
	}
	if (!moves) return false;
	if (!dispatch) return true;

	const tr = state.tr;
	for (const move of moves) {
		const node: PMNode = container.child(from + move.index);
		if (nests(node)) tr.setNodeMarkup(start + blockPos(container, from + move.index), undefined, { ...node.attrs, depth: move.depth });
	}
	dispatch(tr.scrollIntoView());
	return true;
}
