/**
 * Undo and redo: ⌘Z, ⇧⌘Z and ⌘Y, in phrase-sized and one-command steps (steps.ts), the caret put
 * back where it was before the change, and the page scrolled only when the change is off screen
 * (the scroll extension's reveal: a jump, the caret 30% in from the edge it came past). Backspace right after an input rule takes the rule back, leaving what was typed (not the divider's: `keepOnBackspace`).
 * (The undo list as data is the page UI's, ui/history.svelte.ts.)
 *
 * Undo without scrolling is prosemirror-history's `undoNoScroll`; Backspace undoing a rule is
 * prosemirror-inputrules' `undoInputRule`.
 */
import { history as historyPlugin, redoNoScroll, undoNoScroll } from 'prosemirror-history';
import { undoInputRule } from 'prosemirror-inputrules';
import { Selection, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import type { Extension } from '../../core/extension';
import { keptOnBackspace } from '../../core/input-rules';
import { scrollToCaret, withoutScrolling } from '../scroll';
import { stepsPlugin } from './steps';

export { ATOMIC, JOIN, STEP_CHARS, atomic, atomicLabel, endStep, isJoined, isTyping, joinStep } from './steps';
export { beginStep, inStep, stepLabel } from '../../core/steps';

const revealing =
	(cmd: Command): Command =>
	(state, dispatch, view) => {
		if (!cmd(state, dispatch)) return false;
		if (dispatch && view) scrollToCaret(view, { mode: 'reveal' });
		return true;
	};

/** Undo and redo that leave the page where it is unless the change is off screen. */
export const undo = revealing(undoNoScroll);
export const redo = revealing(redoNoScroll);

/**
 * The same for an undo or redo that dispatches its own way, such as y-prosemirror's: it rebuilds
 * the page and scrolls to the selection it puts back, which can be another change's place. That
 * scroll is dropped; the caret goes to the change just undone or redone if it's elsewhere, and the
 * page scrolls only when that change is off screen.
 */
export const revealingChange =
	(cmd: Command): Command =>
	(state, dispatch, view) => {
		if (!dispatch || !view) return cmd(state, dispatch, view);
		const before = view.state.doc;
		if (!withoutScrolling(view, () => cmd(state, dispatch, view))) return false;
		const after = view.state.doc;
		const start = before.content.findDiffStart(after.content);
		if (start != null) {
			const end = Math.max(start, before.content.findDiffEnd(after.content)?.b ?? start);
			const { head } = view.state.selection;
			if (head < start || head > end) {
				const caret = Selection.near(after.resolve(end), -1);
				view.dispatch(view.state.tr.setSelection(caret).setMeta('addToHistory', false));
			}
		}
		scrollToCaret(view, { mode: 'reveal' });
		return true;
	};

/**
 * Backspace right after an input rule: prosemirror-inputrules' `undoInputRule`, with the caret put
 * right after what was typed. Mapped through a rule that replaced its whole block (`> ` making a
 * toggle, `- ` a list row) the caret would land at the start of the next block instead.
 */
export const undoRule: Command = (state, dispatch) => {
	const rules = state.plugins.find((p) => (p.spec as { isInputRules?: boolean }).isInputRules);
	const undoable = rules?.getState(state) as { from: number; text: string; transform: Transaction } | null | undefined;
	// A rule that asked to stay (the divider's) leaves Backspace to the keys after this one.
	if (!undoable || keptOnBackspace(undoable.transform)) return false;
	return undoInputRule(
		state,
		dispatch &&
			((tr) => {
				const at = undoable.from + undoable.text.length;
				if (at <= tr.doc.content.size) tr.setSelection(TextSelection.near(tr.doc.resolve(at), -1));
				dispatch(tr);
			}),
	);
};

export const history: Extension = {
	name: 'history',
	commands: () => ({
		'history.undo': { run: undo, label: 'Undo', keys: ['Mod-z'], step: false },
		'history.redo': { run: redo, label: 'Redo', keys: ['Shift-Mod-z', 'Mod-y'], step: false },
		'history.undoRule': { run: undoRule, label: 'Undo the Markdown shortcut', keys: ['Backspace'], step: 'Undo Markdown shortcut' },
	}),
	keys: () => ({
		'Mod-z': { run: 'history.undo' },
		'Shift-Mod-z': { run: 'history.redo' },
		'Mod-y': { run: 'history.redo' },
		// 1000: it only acts right after an input rule, and then it must beat every other Backspace.
		Backspace: { run: 'history.undoRule', priority: 1000 },
	}),
	// 0: after the cursors; only the section's filter (-1000) comes later. The steps plugin goes
	// first so a step it ends is closed before the history sees the change.
	plugins: () => [
		{ plugin: stepsPlugin(), priority: 0 },
		{ plugin: historyPlugin(), priority: 0 },
	],
};
