/**
 * A line break inside a block: Shift+Enter (not in code, where Shift+Enter leaves the block).
 */
import type { Command } from 'prosemirror-state';
import type { Extension } from '../../core/extension';
import { hardBreakMarkdown } from './markdown';

export const insertHardBreak: Command = (state, dispatch) => {
	const { $from } = state.selection;
	const br = state.schema.nodes.hard_break;
	if ($from.parent.type.name === 'code_block') return false;
	if (!$from.parent.canReplaceWith($from.index(), $from.index(), br)) return false;
	if (dispatch) dispatch(state.tr.replaceSelectionWith(br.create(), false).scrollIntoView());
	return true;
};

export const hardBreak: Extension = {
	name: 'hard-break',
	markdown: hardBreakMarkdown,
	nodes: {
		hard_break: {
			// A new line in code is a line break in text, and the other way around, when a block turns into the other.
			linebreakReplacement: true,
			/**
			 * `lineEnd`: how the line ended in Markdown read with `lineBreaks: 'paragraph'` (`\\`, its
			 * spaces, or `''` for a new line alone), so it's written back the same; null for one typed.
			 * Not saved while unset.
			 */
			attrs: { lineEnd: { default: null } },
			unsetAttrs: { lineEnd: null },
			inline: true,
			group: 'inline',
			selectable: false,
			parseDOM: [{ tag: 'br' }],
			toDOM: () => ['br'],
		},
	},
	// 0: after a code block's Shift+Enter (100), which leaves the block instead.
	keys: () => ({ 'Shift-Enter': { run: insertHardBreak } }),
};
