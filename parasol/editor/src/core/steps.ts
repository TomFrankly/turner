/**
 * One command, one undo step: while a named command, a paste or a drop runs, every change
 * it makes goes into one undo step named for it, however many transactions it dispatches (Paste
 * over a selection deletes, then inserts; a `/` pick removes the `/query`, then turns the block).
 * The history extension's steps plugin reads `openStep()` for each change and closes or joins the
 * step (extensions/history/steps.ts); core only says what is running.
 *
 * One step runs at a time: a command run inside another (a chain, a menu row that runs a command) is part of the outer one.
 */
import type { Command, Transaction } from 'prosemirror-state';

/** Meta: the name of the command, paste or drop a change belongs to ("Indent", "Paste"). */
export const STEP_LABEL = 'parasol:step-label';

/** The step running now: its name and how many changes it has made so far. */
export type OpenStep = { label: string; changes: number };

let open: OpenStep | null = null;

/** The command, paste or drop running now, if any. */
export const openStep = (): OpenStep | null => open;

/** The name `STEP_LABEL` gave a change, if any. */
export const stepLabel = (tr: Transaction): string | undefined => tr.getMeta(STEP_LABEL);

/**
 * Starts a step named `label`; the returned function ends it. A step already running stays the
 * one (the end then does nothing). A paste ends its step in a microtask, after every handler ran.
 */
export function beginStep(label: string): () => void {
	if (open) return () => {};
	const step: OpenStep = { label, changes: 0 };
	open = step;
	return () => {
		if (open === step) open = null;
	};
}

/** Runs `work` as one step named `label`. */
export function inStep<T>(label: string, work: () => T): T {
	const end = beginStep(label);
	try {
		return work();
	} finally {
		end();
	}
}

/** A command whose changes are one undo step named `label` (only when it dispatches). */
export const asStep =
	(label: string, cmd: Command): Command =>
	(state, dispatch, view) =>
		dispatch ? inStep(label, () => cmd(state, dispatch, view)) : cmd(state, dispatch, view);
