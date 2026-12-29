/**
 * Enter in a heading goes on in a paragraph; Backspace in an empty one makes it a paragraph; `# `
 * makes one. The block-convert input rule is shared with code blocks.
 */
import { InputRule } from 'prosemirror-inputrules';
import { ruleRefused } from '../../core/input-rules';
import { TextSelection, type Command } from 'prosemirror-state';
import { keptBlockAttrs, setBlockKeeping } from '../../model/blocks';
import { depthOf, keepDepth } from '../../model/depth';
import { outdentWhenLeavingFlatList } from '../list';

export const exitHeadingOnEnter: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	if (!empty) return false;
	const parent = $from.parent;
	if (parent.type.name !== 'heading') return false;
	const { paragraph } = state.schema.nodes;
	if (dispatch) {
		const tr = state.tr;
		// If at end of heading, just insert new paragraph
		if ($from.parentOffset === parent.content.size) {
			const insertPos = $from.after();
			tr.insert(insertPos, paragraph.create(keepDepth(paragraph, depthOf(parent))));
			tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
		} else {
			// In middle of heading: split, then convert the new block to paragraph
			tr.split($from.pos);
			tr.setNodeMarkup($from.pos + 1, paragraph);
		}
		dispatch(tr.scrollIntoView());
	}
	return true;
};

/** Backspace in an empty heading makes it a paragraph again. */
export const unsetEmptyHeading: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	if (!empty || $from.parentOffset !== 0) return false;
	const parent = $from.parent;
	if (parent.type.name !== 'heading' || parent.content.size !== 0) return false;
	return setBlockKeeping(state.schema.nodes.paragraph)(state, dispatch);
};

/**
 * Converts a block to a new type while keeping its content: deletes just the markdown prefix,
 * then sets the block type.
 */
export function blockConvertInputRule(pattern: RegExp, typeName: string, attrs: Record<string, unknown> | null = null): InputRule {
	return new InputRule(pattern, (state, _match, start, end) => {
		const nodeType = state.schema.nodes[typeName];
		const $start = state.doc.resolve(start);
		if (ruleRefused(state, start, end)) return null;
		// Can we replace this block with the target type?
		if (!$start.node(-1)?.canReplaceWith($start.index(-1), $start.indexAfter(-1), nodeType)) return null;
		// Delete just the markdown prefix (e.g., "## ")
		let tr = state.tr.delete(start, end);
		// Now convert the block type, preserving remaining content
		const mappedStart = tr.mapping.map(start);
		// The block's colour stays, as Turn into keeps it.
		tr = tr.setBlockType(mappedStart, mappedStart, nodeType, { ...keptBlockAttrs($start.parent), ...attrs });
		outdentWhenLeavingFlatList(tr, state.doc, start);
		// Place cursor at the start of the remaining content
		tr = tr.setSelection(TextSelection.near(tr.doc.resolve(mappedStart)));
		return tr.scrollIntoView();
	});
}
