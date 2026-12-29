/**
 * A format turned on at a bare caret (⌘B, ⌘I, the format bar) stays on for everything typed after
 * it, until it is turned off again. The marks don't extend at their end (`inclusive: false`), so
 * without this only the first character typed would get the format.
 *
 * The mode lives in one block. It holds through typing, Backspace or Delete beside the caret,
 * Shift-Enter (a line break stays in the block), a neighbour's new attributes, and changes made
 * elsewhere in the document. It ends on Enter, when the block itself changes shape (a join, a paste
 * that adds blocks, a change of type), when the caret moves or text is selected (the caret then
 * takes the format of where it lands), when something other than text lands at the caret, and on
 * undo or redo. It survives an IME composition: the composed text gets the format when it ends.
 *
 * Any Enter without Shift ends the mode before the Enter chain runs.
 */
import type { Mark, Node } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { isHistoryTransaction } from 'prosemirror-history';
import { ReplaceAroundStep, type Step } from 'prosemirror-transform';

export const stickyMarksKey = new PluginKey<readonly Mark[] | null>('stickyMarks');
const END = 'stickyMarksEnd';

type Start = { pos: number | null };

export function stickyMarksPlugin(): Plugin {
	// Where the caret was when a composition began, and where earlier compositions still being
	// finished began, each mapped through every change since.
	let composing: Start | null = null;
	const finishing = new Set<Start>();
	const track = (tr: Transaction) => {
		for (const start of composing ? [composing, ...finishing] : finishing) {
			if (start.pos === null) continue;
			const mapped = tr.mapping.mapResult(start.pos, -1);
			start.pos = mapped.deletedAcross ? null : mapped.pos;
		}
	};
	return new Plugin<readonly Mark[] | null>({
		key: stickyMarksKey,
		state: {
			init: () => null,
			apply(tr, sticky, oldState, newState) {
				// A composition can begin without a compositionstart reaching the plugin (Android).
				if (tr.getMeta('composition') !== undefined && sticky && !composing) composing = { pos: oldState.selection.from };
				if (tr.docChanged) track(tr);
				if (!newState.selection.empty) return null;
				const meta = tr.getMeta(stickyMarksKey) as readonly Mark[] | undefined;
				if (meta) return meta;
				if (tr.getMeta(END)) return null;
				// A composition rewrites the word it is building, so it isn't read as typing at the
				// caret. It is checked when it ends.
				if (tr.getMeta('composition') !== undefined && composing) return sticky;
				if (!tr.docChanged) {
					if (tr.storedMarksSet) return tr.storedMarks;
					return newState.selection.eq(oldState.selection) ? sticky : null;
				}
				if (!sticky || !oldState.selection.empty || isHistoryTransaction(tr)) return null;
				return editedAtCaret(tr, oldState.selection.from) ? sticky : null;
			},
		},
		// Not during a composition: ProseMirror ends a composition when it sees stored marks.
		appendTransaction(transactions, _old, state) {
			if (transactions.some((tr) => tr.getMeta('composition') !== undefined)) return null;
			const sticky = stickyMarksKey.getState(state);
			if (!sticky || state.storedMarks || !state.selection.empty) return null;
			return state.tr.setStoredMarks(sticky);
		},
		props: {
			handleDOMEvents: {
				// Before any Enter command runs, wherever the caret is in the block (an empty nested row
				// only changes its depth, which would otherwise keep the mode).
				keydown(view, event) {
					if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !stickyMarksKey.getState(view.state)) return false;
					view.dispatch(view.state.tr.setMeta(END, true).setStoredMarks(null));
					return false;
				},
				compositionstart(view) {
					composing = stickyMarksKey.getState(view.state) ? { pos: view.state.selection.from } : null;
					return false;
				},
				compositionend(view) {
					const start = composing;
					composing = null;
					if (!start) return false;
					finishing.add(start);
					// After ProseMirror reads the composed text.
					setTimeout(() => {
						finishing.delete(start);
						const from = start.pos;
						if (view.isDestroyed || view.composing || from === null) return;
						const sticky = stickyMarksKey.getState(view.state);
						const { selection, doc } = view.state;
						if (!sticky || !selection.empty) return;
						const to = selection.from;
						const tr = view.state.tr;
						if (to > from && to <= doc.content.size) {
							if (!textOnly(doc, from, to)) return;
							for (const mark of sticky) tr.addMark(from, to, mark);
						}
						view.dispatch(tr.setStoredMarks(sticky).setMeta(stickyMarksKey, sticky));
					});
					return false;
				},
			},
		},
	});
}

/**
 * Whether the change is typing at the caret: text put in there, Backspace or Delete next to it in
 * its block, Shift-Enter, or changes elsewhere, with the caret left where the change put it. A change
 * that touches the block's own edges (Enter, a join, a conversion, a block put right before or after
 * it) ends the mode, as does anything that replaces the caret's surroundings with something other
 * than text.
 */
function editedAtCaret(tr: Transaction, caret: number): boolean {
	let pos = caret;
	let ok = true;
	tr.steps.forEach((step, i) => {
		if (!ok) return;
		const before = tr.docs[i];
		const after = i + 1 < tr.docs.length ? tr.docs[i + 1] : tr.doc;
		const $pos = before.resolve(pos);
		if (!$pos.parent.inlineContent) {
			ok = false;
			return;
		}
		const start = $pos.start();
		const end = $pos.end();
		// New attributes for a block that keeps its type (an id, a checked to-do) keep the mode.
		if (restyles(step, before, after)) {
			pos = step.getMap().map(pos, 1);
			return;
		}
		step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
			if (!ok) return;
			if (oldStart < start || oldEnd > end) {
				if (oldEnd >= start - 1 && oldStart <= end + 1) ok = false;
				return;
			}
			if (oldEnd < pos || oldStart > pos) return;
			const deleted = oldEnd > oldStart;
			const inserted = newEnd > newStart;
			if (inserted && !textOnly(after, newStart, newEnd)) ok = false;
			else if (deleted && inserted && !textOnly(before, oldStart, oldEnd)) ok = false;
			// Backspace or Delete must be right next to the caret.
			else if (deleted && !inserted && oldStart !== pos && oldEnd !== pos) ok = false;
		});
		pos = step.getMap().map(pos, 1);
	});
	return ok && pos === tr.selection.from;
}

/** Whether the step only changes a block's attributes: it keeps its type and content (setNodeMarkup). */
function restyles(step: Step, before: Node, after: Node): boolean {
	if (!(step instanceof ReplaceAroundStep) || step.insert !== 1) return false;
	if (step.gapFrom !== step.from + 1 || step.gapTo !== step.to - 1) return false;
	if (step.slice.openStart || step.slice.openEnd || step.slice.content.childCount !== 1) return false;
	const old = before.nodeAt(step.from);
	return !!old && old.nodeSize === step.to - step.from && old.type === after.nodeAt(step.from)?.type;
}

/** Whether only text (and line breaks) sits between the positions, in one block. */
function textOnly(doc: Node, from: number, to: number): boolean {
	const $from = doc.resolve(from);
	if (!$from.parent.inlineContent || !$from.sameParent(doc.resolve(to))) return false;
	let ok = true;
	doc.nodesBetween(from, to, (node) => {
		if (node.isText || node.type.name === 'hard_break') return false;
		if (node.isInline) ok = false;
		return ok;
	});
	return ok;
}
