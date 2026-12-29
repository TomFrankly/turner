/**
 * Checking to-dos: Mod+Enter on the caret's to-do (or every to-do a selection touches, or every
 * selected block's), and a press on a to-do's box. A set of to-dos is checked unless all of them
 * already are (Notion). Each toggle is its own undo step, apart from the typing around it.
 *
 * On a block that isn't a to-do, Mod+Enter is left alone.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { closeHistory } from 'prosemirror-history';
import type { Command, EditorState, Transaction } from 'prosemirror-state';
import { nodeAt } from '../../model/blocks';
import { isFlatListItem } from './rows';

/** Marks a toggle: the list plugin closes the undo step after it too, so typing next starts a new one. */
export const TODO_STEP = 'list.todoStep';

const isTodo = (node: PMNode | null | undefined): node is PMNode => isFlatListItem(node) && node!.attrs.kind === 'todo';

/** Checks every to-do at these positions, or unchecks them all if all are checked; null if none is a to-do. */
export function toggleTodosAt(state: EditorState, positions: Iterable<number>): Transaction | null {
	const todos: { pos: number; node: PMNode }[] = [];
	for (const pos of positions) {
		const node = nodeAt(state.doc, pos);
		if (isTodo(node)) todos.push({ pos, node });
	}
	if (!todos.length) return null;
	const checked = !todos.every((t) => t.node.attrs.checked);
	const tr = state.tr;
	for (const { pos, node } of todos) if (!!node.attrs.checked !== checked) tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked });
	return closeHistory(tr).setMeta(TODO_STEP, true);
}

/** Mod+Enter: the to-dos the caret or the text selection is in. Not taken anywhere else. */
export const toggleTodo: Command = (state, dispatch) => {
	const { from, to } = state.selection;
	const positions: number[] = [];
	state.doc.nodesBetween(from, to, (node, pos) => {
		if (isTodo(node)) positions.push(pos);
		return !node.isTextblock;
	});
	const tr = toggleTodosAt(state, positions);
	if (!tr) return false;
	dispatch?.(tr);
	return true;
};
