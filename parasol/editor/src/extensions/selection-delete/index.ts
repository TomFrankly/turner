/**
 * What a selection takes out when it's deleted or typed over: only what the person sees selected.
 * ProseMirror's own delete does that nearly everywhere; model/clear.ts has the places it doesn't (the
 * blocks a closed toggle hides, containers that don't join, a table's last cell). There, the selection
 * is taken out first, and the text, the word being composed or the paste then goes on at the
 * caret, as one undo step.
 */
import { Plugin, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Extension } from '../../core/extension';
import { inStep } from '../../core/steps';
import { clearSelection } from '../../model/clear';
import { isOpen, isToggle } from '../toggle';

const clear = (state: EditorState, split = false) => clearSelection(state, (pos, node) => isToggle(node) && !isOpen(state, pos), split);

/** The selection taken out: `tr.deleteSelection()`, but never more than what is seen selected. */
export const removeSelection = (state: EditorState): Transaction => clear(state) ?? state.tr.deleteSelection();

/** Takes the selection out ahead of an edit, where ProseMirror's own delete would do more; false where it does right. */
function clearFirst(view: EditorView, split = false): boolean {
	const tr = view.editable ? clear(view.state, split) : null;
	if (tr) view.dispatch(tr.scrollIntoView());
	return !!tr;
}

export function selectionDeletePlugin(): Plugin {
	return new Plugin({
		props: {
			handleKeyDown(view, event) {
				const { key } = event;
				const letter = event.ctrlKey && !event.metaKey && !event.altKey && (key === 'h' || key === 'd');
				if (key === 'Backspace' || key === 'Delete' || letter) return clearFirst(view);
				// The break Enter makes is the one between the two lines.
				return key === 'Enter' && !event.metaKey && !event.ctrlKey && clearFirst(view, true);
			},
			handleTextInput: (view, _from, _to, text) =>
				inStep('Typing', () => {
					if (!clearFirst(view)) return false;
					const { from, to } = view.state.selection;
					const plain = () => view.state.tr.insertText(text, from, to);
					if (!view.someProp('handleTextInput', (f) => f(view, from, to, text, plain))) view.dispatch(plain());
					return true;
				}),
			// After the paste's own start (1000), so it's in the paste's step.
			handlePaste: (view) => (clearFirst(view), false),
			handleDOMEvents: {
				// The browser writes a composed word, and an on-screen keyboard's letter, over the selection itself.
				compositionstart: (view) => (clearFirst(view), false),
				beforeinput: (view, event) => (/^insert(Text|ReplacementText|CompositionText)$/.test(event.inputType) && clearFirst(view), false),
			},
		},
	});
}

export const selectionDelete: Extension = {
	name: 'selection-delete',
	// 999: after the 1000 band (the browser's caret read, a paste's start) and Hemingway's refusals, before every key and paste handler.
	plugins: () => [{ plugin: selectionDeletePlugin(), priority: 999 }],
};
