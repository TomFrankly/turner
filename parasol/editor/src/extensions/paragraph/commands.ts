/**
 * Enter at the true start of a text block inserts a paragraph above it, and the command the
 * divider and other blocks use to go in under the caret's block.
 */
import type { Node, Schema } from 'prosemirror-model';
import { splitBlockAs } from 'prosemirror-commands';
import { NodeSelection, TextSelection, type Command } from 'prosemirror-state';
import { blockAt } from '../../model/blocks';
import { depthOf, keepDepth } from '../../model/depth';

/**
 * Enter at the true start of a non-empty text block inserts a blank paragraph above it and
 * leaves that block unchanged, the caret still on its text (every editor moves the line down with
 * the caret). A caret with any content to its left does not match, so the normal split keeps that
 * content on the block. A list row's start is the list's own (an empty row of its kind above).
 */
export const insertParagraphAboveAtBlockStart: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	if (!empty) return false;
	const block = $from.parent;
	if (!block.isTextblock || block.content.size === 0) return false;
	if ($from.parentOffset !== 0) return false;
	if (block.type.name === 'code_block' || block.type.name === 'flat_list_item') return false;

	// At the start of a quote, the block is the quote. A later line in the quote inserts above that line only.
	let blockDepth = $from.depth;
	while (blockDepth > 1) {
		const parent = $from.node(blockDepth - 1);
		if (parent.type.name !== 'blockquote') break;
		if ($from.index(blockDepth - 1) !== 0) break;
		blockDepth -= 1;
	}

	const insertAt = $from.before(blockDepth);
	const $insert = state.doc.resolve(insertAt);
	const paragraph = state.schema.nodes.paragraph;
	if (!$insert.parent.canReplaceWith($insert.index(), $insert.index(), paragraph)) return false;

	if (dispatch) {
		const tr = state.tr.insert(insertAt, paragraph.create(keepDepth(paragraph, depthOf($from.node(blockDepth)))));
		tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map($from.pos)));
		dispatch(tr.scrollIntoView());
	}
	return true;
};

/**
 * Enter's fallback: splits the block, and a new line made at the end of a nested block sits at
 * its depth; split anywhere else, both halves keep the block's attributes, but the blank lines
 * read before it (`gap`), which stay with the first half: the second is a new line.
 */
const split = splitBlockAs((node, atEnd, $from) => {
	if (!atEnd && node.attrs.gap != null) return { type: node.type, attrs: { ...node.attrs, gap: null } };
	if (!atEnd || !depthOf(node)) return null;
	const type = $from.node(-1).contentMatchAt($from.indexAfter(-1)).defaultType;
	return type ? { type, attrs: keepDepth(type, depthOf(node)) ?? undefined } : null;
});
export function splitKeepingDepth(...args: Parameters<Command>): boolean {
	return split(...args);
}

/**
 * Puts a block under the caret's block, or in its place if the line is empty, and leaves the caret
 * on a line to type on: the text line after it when there is
 * one, a new empty line when the block is the last in its container. When another block that
 * holds no text of its own follows (a picture, another divider), nothing is added and the new
 * block is selected, so no stray empty lines pile up between blocks; Enter there makes a line.
 */
export const insertBlock =
	(make: (schema: Schema) => Node): Command =>
	(state, dispatch) => {
		// The caret's block, in its container (a divider made in a quote lands in the quote).
		const block = blockAt(state.selection.$from);
		if (!block) return false;
		if (dispatch) {
			const empty = block.node.isTextblock && block.node.content.size === 0;
			const to = block.pos + block.node.nodeSize;
			const from = empty ? block.pos : to;
			// At the caret's block's depth (a sub-page made on a nested line sits there).
			const depth = depthOf(block.node);
			const made = make(state.schema);
			const node = keepDepth(made.type, depth) ? made.type.create({ ...made.attrs, depth }, made.content, made.marks) : made;
			const { paragraph } = state.schema.nodes;
			const next = state.doc.resolve(to).nodeAfter;
			const after = from + node.nodeSize;
			if (next?.isTextblock) {
				const tr = state.tr.replaceWith(from, to, node);
				dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
			} else if (next && NodeSelection.isSelectable(node)) {
				const tr = state.tr.replaceWith(from, to, node);
				dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)).scrollIntoView());
			} else {
				const tr = state.tr.replaceWith(from, to, [node, paragraph.create(keepDepth(paragraph, depth))]);
				dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
			}
		}
		return true;
	};
