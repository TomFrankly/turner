/**
 * The list keys' commands for Enter and Backspace: Enter splits a row, adds an empty row above at
 * a row's start, or leaves the list from an empty one; Backspace at a row's start turns it to text
 * or joins it up. Each works on the row's own container (the document or a quote), so lists in a
 * quote behave as they do outside. Tab is depth.ts, Mod+Enter todo.ts.
 *
 * No wrapped ("legacy") lists, block drag helpers, Notion block ids or colours.
 */
import type { Command, EditorState, Transaction } from 'prosemirror-state';
import { TextSelection } from 'prosemirror-state';
import { keepDepth, nests, typeNests } from '../../model/depth';
import { changeFlatListDepth } from './depth';
import { blockPos } from '../../model/blocks';
import { applyChildOutdenting, collectChildrenToOutdent, flatDepth, isFlatListItem, rowContext } from './rows';

type Dispatch = ((tr: Transaction) => void) | undefined;

const caretNear = (tr: Transaction, pos: number) => {
	try {
		tr.setSelection(TextSelection.near(tr.doc.resolve(pos)));
	} catch {
		/* keep the default selection */
	}
};

export function splitOrExitFlatListItem(state: EditorState, dispatch?: Dispatch): boolean {
	const { $from, empty } = state.selection;
	if (!empty || !isFlatListItem($from.parent)) return false;
	if (!dispatch) return true;

	const node = $from.parent;
	const pos = $from.before();
	if (node.content.size === 0) {
		if (flatDepth(node) > 0) return changeFlatListDepth(state, dispatch, 'outdent');
		// A paragraph in its place; the rows under it stay there when paragraphs nest, else move up.
		const { paragraph } = state.schema.nodes;
		const tr = state.tr.replaceWith(pos, pos + node.nodeSize, paragraph.create({ id: node.attrs.id, color: node.attrs.color }));
		if (!typeNests(paragraph)) applyChildOutdenting(tr, collectChildrenToOutdent(state.doc, pos, node));
		caretNear(tr, pos + 1);
		dispatch(tr.scrollIntoView());
		return true;
	}

	// At the very start: an empty row of the same kind and depth goes above, and the caret stays with the text.
	if ($from.parentOffset === 0) {
		const tr = state.tr.insert(pos, node.type.create({ ...node.attrs, checked: false }));
		tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map($from.pos)));
		dispatch(tr.scrollIntoView());
		return true;
	}

	const tr = state.tr.split($from.pos);
	const mapped = tr.mapping.map($from.pos);
	const newPos = tr.doc.resolve(mapped).before();
	const created = tr.doc.nodeAt(newPos);
	if (created && isFlatListItem(created)) tr.setNodeMarkup(newPos, undefined, { ...created.attrs, checked: false, start: null });
	dispatch(tr.scrollIntoView());
	return true;
}

/**
 * Backspace at the start of a list row (in the document or a quote) turns it into a paragraph
 * and keeps its text. When paragraphs nest (the nest extension) it stays at its depth and
 * its children stay under it, as in Notion; when they can't, only a top-level row turns,
 * and its children move up a level. An empty nested row is joinNestedFlatListOnBackspace's.
 */
export function convertTopLevelFlatListOnBackspace(state: EditorState, dispatch?: Dispatch): boolean {
	const { $from, empty } = state.selection;
	if (!empty || $from.parentOffset !== 0 || $from.depth < 1) return false;
	if (!isFlatListItem($from.parent)) return false;
	const node = $from.parent;
	const depth = flatDepth(node);
	const { paragraph } = state.schema.nodes;
	const keeps = typeNests(paragraph);
	if (depth > 0 && (!keeps || !node.content.size)) return false;
	if (!dispatch) return true;

	const pos = $from.before();
	const attrs = { ...(keepDepth(paragraph, depth) ?? {}), id: node.attrs.id, color: node.attrs.color };
	const tr = state.tr.replaceWith(pos, pos + node.nodeSize, paragraph.create(attrs, node.content.size ? node.content : undefined));
	if (!keeps) applyChildOutdenting(tr, collectChildrenToOutdent(state.doc, pos, node));
	caretNear(tr, pos + 1);
	dispatch(tr.scrollIntoView());
	return true;
}

/**
 * Backspace at the start of an empty nested list row: it goes, and the caret goes up to the end
 * of the block above; the rows under it move up into its place. Where paragraphs can't
 * nest, a nested row with text joins onto the block above the same way.
 */
export function joinNestedFlatListOnBackspace(state: EditorState, dispatch?: Dispatch): boolean {
	const { $from, empty } = state.selection;
	if (!empty || $from.parentOffset !== 0) return false;
	const row = rowContext($from);
	if (!row || !isFlatListItem(row.node) || flatDepth(row.node) === 0) return false;
	const { node, pos, container, index } = row;

	if (node.content.size && typeNests(state.schema.nodes.paragraph)) return false;
	const prev = index > 0 ? container.child(index - 1) : null;
	if (!prev?.isTextblock) return false;
	if (!prev.canReplace(prev.childCount, prev.childCount, node.content)) return false;
	if (!dispatch) return true;

	const current = flatDepth(node);
	const drop = nests(prev) ? 1 : current + 1;
	const children: Array<{ originalPos: number; newDepth: number }> = [];
	for (let i = index + 1; i < container.childCount; i++) {
		const child = container.child(i);
		if (!isFlatListItem(child) || flatDepth(child) <= current) break;
		children.push({ originalPos: row.start + blockPos(container, i), newDepth: Math.max(0, flatDepth(child) - drop) });
	}

	const tr = state.tr;
	const joinAt = pos - 1;
	if (node.content.size) tr.insert(joinAt, node.content);
	const itemPos = tr.mapping.map(pos);
	tr.delete(itemPos, itemPos + node.nodeSize);
	applyChildOutdenting(tr, children);
	try {
		tr.setSelection(TextSelection.create(tr.doc, joinAt));
	} catch {
		/* keep the default selection */
	}
	dispatch(tr.scrollIntoView());
	return true;
}

/** Tab and Shift+Tab are swallowed in a list, so a Tab that can't indent doesn't throw focus out mid-list. */
export const inList: Command = (state) => isFlatListItem(state.selection.$from.parent);
