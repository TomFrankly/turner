/**
 * How changes group into undo steps, on top of prosemirror-history:
 *
 * - Typing makes phrase-sized steps: a step closes after 10 changed characters or a `.` `!` `?`,
 *   when the caret moves elsewhere, and (prosemirror-history's own rule) after a 500ms pause.
 * - Everything else is atomic: one command, one step, apart from the typing before and after it.
 *   An atomic change is one tagged with `atomic(tr, label)`, an input rule's, a paste, drop or cut,
 *   or any change that isn't plain text in one block (Enter, Tab, a mark, a to-do click, a move).
 * - A command, a paste or a drop is one step however many changes it dispatches (core/steps.ts:
 *   every named command runs in one, a paste and a drop open one): its first change closes the
 *   typing before it, the rest join it, and each carries the step's name (`STEP_LABEL`).
 * - `joinStep(tr)` adds a change to the step before it: the `/` menu's pick joins the `/query`
 *   typing (which a typed `/` starts), so one undo takes both; the same for `@` and its mention.
 * - `endStep(tr)` ends the typing step without changing anything: the page hidden or left.
 * - An IME composition (Japanese, Chinese, an accent popup, Android's keyboard) is never split:
 *   its updates (`n`, `に`, `にh`, `にほ`) are one step with what was typed before it, and a step
 *   that fills up during one closes after it, counting the text it left.
 *
 * These rules close prosemirror-history's groups; there is no separate snapshot history.
 */
import { closeHistory, isHistoryTransaction } from 'prosemirror-history';
import { ReplaceStep } from 'prosemirror-transform';
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';
import { STEP_LABEL, openStep } from '../../core/steps';

/** Meta: this change is one undo step of its own; the value is its label ("Move block"). */
export const ATOMIC = 'parasol:atomic';
/** Meta: this change belongs to the step before it (a menu pick after its `/query`). */
export const JOIN = 'parasol:join-step';
/** Meta: what's typed next is a new step. */
const END = 'parasol:end-step';

/** Tags a change as one undo step of its own, with the label the undo list shows. */
export const atomic = (tr: Transaction, label: string) => tr.setMeta(ATOMIC, label);
/**
 * Adds a change to the undo step before it, however long after it comes. prosemirror-history
 * never starts a new group for an appended transaction, so the change says it is one.
 */
export const joinStep = (tr: Transaction) => tr.setMeta(JOIN, true).setMeta('appendedTransaction', tr);
/** The label `atomic` gave a change, if any. */
export const atomicLabel = (tr: Transaction): string | undefined => tr.getMeta(ATOMIC);
/** True for a change `joinStep` (or a running command's later changes) added to the step before it. */
export const isJoined = (tr: Transaction): boolean => !!tr.getMeta(JOIN);
/** Ends the typing step: what's typed next is a step of its own (the page hidden, the tab left). */
export const endStep = (tr: Transaction) => tr.setMeta(END, true);

/** A typing step closes once this many characters have changed. */
export const STEP_CHARS = 10;
const SENTENCE_END = /[.!?]$/;
/** Typed alone, these start a step: the menu they open joins its pick to the `/query` or `@query`. */
const MENU_CHARS = new Set(['/', '@']);
/** prosemirror-history's own pause (its default `newGroupDelay`), after which it starts a step. */
export const STEP_PAUSE = 500;

/** `composition`: the IME composition the last change was part of (ProseMirror's id), or 0. */
type Steps = { chars: number; closeNext: boolean; time: number; composition: number };

export const stepsKey = new PluginKey<Steps>('history-steps');

/** True for a change that is only text typed or deleted inside one text block. */
export function isTyping(tr: Transaction): boolean {
	if (!tr.steps.length) return false;
	return tr.steps.every((step, i) => {
		if (!(step instanceof ReplaceStep)) return false;
		const { slice, from, to } = step as unknown as { slice: { openStart: number; openEnd: number; content: { forEach(f: (n: { isText: boolean }) => void): void } }; from: number; to: number };
		if (slice.openStart || slice.openEnd) return false;
		let text = true;
		slice.content.forEach((n) => (text &&= n.isText));
		if (!text) return false;
		const doc = tr.docs[i];
		const $from = doc.resolve(from);
		return $from.parent.isTextblock && $from.sameParent(doc.resolve(to));
	});
}

function isAtomic(tr: Transaction, state: EditorState): boolean {
	if (tr.getMeta(ATOMIC) !== undefined) return true;
	const ui = tr.getMeta('uiEvent');
	if (ui === 'paste' || ui === 'drop' || ui === 'cut') return true;
	// The input-rules plugin tags what its rules dispatch with itself.
	if (state.plugins.some((p) => (p.spec as { isInputRules?: boolean }).isInputRules && tr.getMeta(p))) return true;
	return !isTyping(tr);
}

/** The text just before the caret after the change, for sentence ends. */
const lastChar = (tr: Transaction) => {
	const { $head } = tr.selection;
	return $head.parent.textBetween(Math.max(0, $head.parentOffset - 1), $head.parentOffset, undefined, '￼');
};

const typedText = (tr: Transaction) => {
	const step = tr.steps[0] as unknown as { slice?: { content: { textBetween(a: number, b: number): string; size: number } } };
	return tr.steps.length === 1 && step.slice ? step.slice.content.textBetween(0, step.slice.content.size) : '';
};

/**
 * Decides each change's step, and closes prosemirror-history's open group when a step ends.
 * Its state field runs just before the history's (same priority, earlier in the extension), so the
 * `closeHistory` flag it sets on the transaction is there when the history reads it.
 */
export function stepsPlugin(): Plugin<Steps> {
	return new Plugin<Steps>({
		key: stepsKey,
		state: {
			init: () => ({ chars: 0, closeNext: false, time: 0, composition: 0 }),
			apply(tr, prev, state) {
				const fresh = { chars: 0, closeNext: true, time: tr.time, composition: 0 };
				if (isHistoryTransaction(tr)) return fresh;
				if (tr.getMeta(END)) return { ...prev, closeNext: true };
				// The caret moved on its own (a click, an arrow): what's typed next is a new step.
				// (Not one inside a composition: the IME moves it as it goes.)
				if (!tr.docChanged) return tr.selectionSet && !tr.selection.eq(state.selection) && !tr.getMeta('composition') ? { ...prev, closeNext: true } : prev;
				if (tr.getMeta('addToHistory') === false) return prev;
				const composition: number = tr.getMeta('composition') ?? 0;
				// A command, paste or drop running (core/steps.ts): its first change starts its step,
				// the rest join it. A change it says joins the step before (a `/` pick) still does.
				const running = tr.getMeta('appendedTransaction') && !tr.getMeta(JOIN) ? null : openStep();
				if (running) {
					if (tr.getMeta(STEP_LABEL) === undefined) tr.setMeta(STEP_LABEL, running.label);
					if (running.changes++ && !tr.getMeta(JOIN)) joinStep(tr);
					else if (!tr.getMeta(JOIN)) closeHistory(tr);
					return { ...fresh, composition };
				}
				// ProseMirror tags each change of a composition with its id, and prosemirror-history
				// keeps them in one group unless told to close it; so after its first change, nothing
				// closes the step until the composition is over. Each update replaces the text composed
				// so far, so the characters counted are the change in length, not one per update.
				if (composition && composition === prev.composition) {
					const chars = prev.chars + Math.abs(tr.doc.content.size - tr.before.content.size);
					return { chars, closeNext: prev.closeNext || chars >= STEP_CHARS || SENTENCE_END.test(lastChar(tr)), time: tr.time, composition };
				}
				if (tr.getMeta(JOIN)) return fresh;
				// Appended changes (list ordinals, normalizing) ride with the change they follow.
				if (tr.getMeta('appendedTransaction')) return prev;
				if (isAtomic(tr, state)) {
					closeHistory(tr);
					return { ...fresh, composition };
				}
				// After a pause the history starts a step itself; count from there.
				let chars = tr.time - prev.time > STEP_PAUSE ? 0 : prev.chars;
				// A typed `/` or `@` starts a step, so the menu pick that may follow joins only the query.
				if (prev.closeNext || MENU_CHARS.has(typedText(tr))) {
					closeHistory(tr);
					chars = 0;
				}
				chars += Math.max(1, Math.abs(tr.doc.content.size - tr.before.content.size));
				return { chars, closeNext: chars >= STEP_CHARS || SENTENCE_END.test(lastChar(tr)), time: tr.time, composition };
			},
		},
	});
}
