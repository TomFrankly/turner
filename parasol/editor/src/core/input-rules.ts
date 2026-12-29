/**
 * Where an input rule's match is when its handler runs.
 *
 * prosemirror-inputrules runs rules two ways: on text typed (`handleTextInput`), before that text
 * is in the document, and when an IME composition ends (`compositionend`: Japanese or Chinese
 * input, an accent popup, a dead key, Android's keyboard), when all of it already is. And typed
 * text may be more than one character (iOS autocorrect, Android's word commits). A handler that
 * only deletes `start`..`end` works in every case; one that keeps part of the match (a mark rule
 * keeps the text between its markers) starts from `wholeMatch`, which puts the typed text in first.
 *
 */
import type { EditorState, Transaction } from 'prosemirror-state';

const KEEP_ON_BACKSPACE = 'editor.keepOnBackspace';

/**
 * Marks a rule's change as one Backspace right after it doesn't take back (history.undoRule): the
 * divider's, where Backspace in the blank line under it removes that line instead, as Notion does.
 * ⌘Z still takes it back. Returns the transaction.
 */
export function keepOnBackspace(tr: Transaction): Transaction {
	return tr.setMeta(KEEP_ON_BACKSPACE, true);
}

/** True when the rule that made this change marked it with `keepOnBackspace`. */
export const keptOnBackspace = (tr: Transaction): boolean => tr.getMeta(KEEP_ON_BACKSPACE) === true;

/**
 * True where no input rule may fire: in a code block, in inline code (the text the match
 * covers, or the caret's own marks, which is where the typed character goes), or inside a node
 * whose spec says `inputRules: false` (a toggle's title, when it comes). A node whose spec says
 * `inputRules: 'inline'` (a table cell) refuses only block rules: marks, links and smart typing
 * still fire there, `# ` and `- ` don't. Every rule asks this first, saying which kind it is, so
 * characters typed there stay as typed.
 */
export function ruleRefused(state: EditorState, start: number, end: number, kind: 'block' | 'inline' = 'block'): boolean {
	const $start = state.doc.resolve(start);
	for (let depth = $start.depth; depth > 0; depth--) {
		const spec = $start.node(depth).type.spec;
		if (spec.code || spec.inputRules === false || (spec.inputRules === 'inline' && kind === 'block')) return true;
	}
	const code = state.schema.marks.code;
	if (!code) return false;
	if (code.isInSet(state.storedMarks ?? state.selection.$from.marks())) return true;
	return start < end && state.doc.rangeHasMark(start, end, code);
}

/**
 * A transaction with the whole match in the document, from `start` to the returned `end`: the
 * typed part not in yet is inserted at `end`. Null when the document there isn't the start of the
 * match (text typed over a selection), so the rule leaves it alone.
 */
export function wholeMatch(state: EditorState, match: RegExpMatchArray, start: number, end: number): { tr: Transaction; end: number } | null {
	const text = match[0];
	const inDoc = state.doc.textBetween(start, end, undefined, '￼');
	if (!text.startsWith(inDoc)) return null;
	const tr = state.tr;
	if (inDoc.length < text.length) tr.insertText(text.slice(inDoc.length), end);
	return { tr, end: start + text.length };
}
