/**
 * Turning the caret's block into a list row, or into a block that isn't one (the rows nested
 * under a list row it replaces move up): what the `/` menu runs. Headings, quotes and code use
 * `toBlock` too.
 */
import type { Command } from 'prosemirror-state';
import { isContainer } from '../../model/blocks';
import type { FlatListKind } from '../../model/flat';
import { flatDepth, outdentWhenLeavingFlatList } from './rows';

/** Turns the caret's block into a list row of this kind. */
export const toList =
	(kind: FlatListKind): Command =>
	(state, dispatch) => {
		const { $from } = state.selection;
		// A block of a container's (the document's, a quote's; model/blocks.ts).
		if ($from.depth < 1 || !isContainer($from.node(-1))) return false;
		if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
		const node = $from.parent;
		if (dispatch) {
			const attrs = { ...node.attrs, kind, depth: flatDepth(node), checked: false };
			dispatch(state.tr.setBlockType($from.pos, $from.pos, state.schema.nodes.flat_list_item, attrs).scrollIntoView());
		}
		return true;
	};

/**
 * Another block type (the `/` menu's Text, Heading, Quote, Code): the new block keeps the old
 * one's depth when it can nest, so the blocks nested under it stay; when it can't, they move up.
 */
export const toBlock =
	(cmd: Command): Command =>
	(state, dispatch, view) => {
		const { $from } = state.selection;
		const inside = $from.pos;
		return cmd(
			state,
			dispatch &&
				((tr) => {
					if ($from.depth >= 1) outdentWhenLeavingFlatList(tr, state.doc, inside);
					dispatch(tr);
				}),
			view,
		);
	};
