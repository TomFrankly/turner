/**
 * A stored code mark goes once the caret is away from code. Deleting the last of an inline
 * code span (or selected code text) leaves the code mark stored at the caret, so the next thing
 * typed would be code again with no code in sight. After any change to the document, a stored code
 * mark stays only while the caret touches code. A stored mark set on purpose (⌘E with a bare
 * caret) changes no text, so it stays for the next character.
 */
import { Plugin, type EditorState } from 'prosemirror-state';
import { keepRuleState } from '../../core/appended';

/** True when the caret is in inline code or right beside it. */
export function caretTouchesCode(state: EditorState): boolean {
	const code = state.schema.marks.code;
	const { $from, empty } = state.selection;
	if (!code || !empty) return false;
	return !!(code.isInSet($from.marks()) || ($from.nodeBefore && code.isInSet($from.nodeBefore.marks)) || ($from.nodeAfter && code.isInSet($from.nodeAfter.marks)));
}

export const storedCodePlugin = () =>
	new Plugin({
		appendTransaction(trs, _old, state) {
			const code = state.schema.marks.code;
			if (!code || !state.selection.empty || !code.isInSet(state.storedMarks ?? [])) return null;
			if (!trs.some((tr) => tr.docChanged) || caretTouchesCode(state)) return null;
			// Backspace may still take back a rule that just ran.
			return keepRuleState(trs, state.tr.removeStoredMark(code), state);
		},
	});
