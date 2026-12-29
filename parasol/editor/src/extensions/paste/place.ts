/**
 * Where pasted blocks (from text) land. An empty line takes them in its place, wherever it is
 * (in a quote, or an empty list row, whose depth the pasted rows start from).
 * A list row with text keeps its kind and depth: the first block's text joins it at the
 * caret and the rest follow it, rows at depths relative to it (fit.ts). Anywhere else they go
 * after the block the caret is in (model/insert.ts).
 */
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { Selection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isContainer } from '../../model/blocks';
import { insertBlocks } from '../../model/insert';
import { depthOf, nests, withDepth } from '../../model/depth';
import { isFlatListItem } from '../list';
import { removeSelection } from '../selection-delete';
import { pasteFitted } from './fit';

/**
 * The leading run of blocks that nest moved so its first block sits at `base`, the rest keeping
 * their depth relative to it; later blocks are left alone (they follow a block that can't nest).
 */
export function rowsFrom(nodes: PMNode[], base: number): PMNode[] {
	if (!nodes.length || !nests(nodes[0])) return nodes;
	const shift = base - depthOf(nodes[0]);
	let leading = true;
	return nodes.map((node) => {
		leading &&= nests(node);
		return leading ? withDepth(node, Math.max(0, depthOf(node) + shift)) : node;
	});
}

/** Replaces the empty text block the caret is in with the blocks. False when it can't hold them there. */
function replaceEmptyLine(view: EditorView, nodes: PMNode[]): boolean {
	const { $from } = view.state.selection;
	const line = $from.parent;
	if ($from.depth < 1 || !line.isTextblock || line.content.size > 0 || line.type.spec.code) return false;
	const blocks = rowsFrom(nodes, depthOf(line));
	const container = $from.node(-1);
	const index = $from.index(-1);
	// A picture or a clip last in its container (the page, a quote) leaves a line to type on after it.
	const last = blocks[blocks.length - 1];
	const atEnd = isContainer(container) && index === container.childCount - 1;
	const content = last.isTextblock || !atEnd ? blocks : [...blocks, view.state.schema.nodes.paragraph.create()];
	if (!container.canReplace(index, index + 1, Fragment.from(content))) return false;
	const from = $from.before();
	const tr = view.state.tr.replaceWith(from, $from.after(), content);
	const end = from + blocks.reduce((n, b) => n + b.nodeSize, 0);
	try {
		tr.setSelection(Selection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), last.isTextblock ? -1 : 1));
	} catch {
		/* keep the default selection */
	}
	view.dispatch(tr.scrollIntoView());
	return true;
}

/** Puts pasted blocks where they belong (above). */
export function placeBlocks(view: EditorView, nodes: PMNode[]): void {
	if (!nodes.length) return;
	const { selection } = view.state;
	if (!selection.empty) view.dispatch(removeSelection(view.state));
	if (replaceEmptyLine(view, nodes)) return;
	if (isFlatListItem(view.state.selection.$from.parent) && pasteFitted(view, rowsFrom(nodes, 0))) return;
	insertBlocks(view, nodes);
}
