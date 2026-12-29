/**
 * Which paste handlers a paste went through, and which one took it: the paste pipeline's trace.
 * Core records it as each handler is asked
 * (plugins.ts); the paste extension starts a new one when a paste comes in and notes ProseMirror's
 * own paste when no handler took it. Read it in a test or a console: `pasteTrace(view)`.
 */
import type { EditorView } from 'prosemirror-view';

export type PasteTrace = {
	/** Each handler asked, in order. */
	asked: string[];
	/** The handler that took the paste: a handler's name, `prosemirror` for its own paste, or null while open. */
	took: string | null;
	at: number;
};

const traces = new WeakMap<EditorView, PasteTrace>();

/** The last paste's trace. */
export const pasteTrace = (view: EditorView): PasteTrace | null => traces.get(view) ?? null;

/** Starts a new trace for a paste coming in. */
export function startPasteTrace(view: EditorView): PasteTrace {
	const trace: PasteTrace = { asked: [], took: null, at: Date.now() };
	traces.set(view, trace);
	return trace;
}

/** Notes that `name` was asked, and whether it took the paste. */
export function notePaste(view: EditorView, name: string, took: boolean) {
	const trace = traces.get(view) ?? startPasteTrace(view);
	trace.asked.push(name);
	if (took && trace.took === null) trace.took = name;
}
