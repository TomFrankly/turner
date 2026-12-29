/**
 * The media blocks' commands: Enter on a selected picture or clip starts a paragraph under it
 * (also how a picture's caption is left with Enter).
 *
 * Moved out of index.ts so the picture's view can use it.
 */
import { NodeSelection, TextSelection, type Command } from 'prosemirror-state';
import { depthOf, keepDepth } from '../../model/depth';

/** New here: Enter on a selected picture or clip starts a paragraph under it. */
export const paragraphAfterSelectedNode: Command = (state, dispatch) => {
	const sel = state.selection;
	if (!(sel instanceof NodeSelection) || !sel.node.isBlock) return false;
	if (dispatch) {
		const { paragraph } = state.schema.nodes;
		const tr = state.tr.insert(sel.to, paragraph.create(keepDepth(paragraph, depthOf(sel.node))));
		tr.setSelection(TextSelection.create(tr.doc, sel.to + 1));
		dispatch(tr.scrollIntoView());
	}
	return true;
};
