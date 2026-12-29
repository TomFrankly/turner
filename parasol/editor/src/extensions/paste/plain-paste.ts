/**
 * The ends of the paste pipeline. First (1000): a new trace for the paste (core/paste-trace.ts),
 * an undo step of its own named "Paste" (whatever handler takes it and however many changes it
 * makes, the paste is one step: core/steps.ts; a drop, likewise, is one step named "Drag"),
 * and Mod+Shift+V, which pastes the text as text: no Markdown, no links,
 * no formatting, each line a line (in a list row, a row of its kind). Last (-1000): notes in the
 * trace that no handler took it, so ProseMirror's own paste did.
 *
 * The browser pastes Mod+Shift+V itself (as "paste and match style"), so the key only marks the paste that follows.
 */
import { Fragment, Slice } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import type { PasteHandler } from '../../core/extension';
import { pasteTrace, startPasteTrace } from '../../core/paste-trace';
import { beginStep } from '../../core/steps';
import { flatKind, isFlatListItem } from '../list';
import { pasteFitted } from './fit';
import { linesAsRows } from './list-text';

/** Views whose next paste is plain, until when. */
const plainUntil = new WeakMap<EditorView, number>();

/** Mod+Shift+V: the paste coming next is plain. Left for the browser to paste. */
export function markPlainPaste(view: EditorView, event: KeyboardEvent): boolean {
	if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'v') markNextPastePlain(view);
	return false;
}

/** The paste coming next is plain (Mod+Shift+V, or Paste as plain text from a menu). */
export const markNextPastePlain = (view: EditorView): void => void plainUntil.set(view, Date.now() + 1000);

/** The text as lines of plain text, fitted where the caret is. */
export function pastePlainText(view: EditorView, text: string): boolean {
	const { schema, selection } = view.state;
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const parent = selection.$from.parent;
	if (parent.type.spec.code || lines.length === 1) {
		view.dispatch(view.state.tr.insertText(parent.type.spec.code ? lines.join('\n') : lines[0]).scrollIntoView().setMeta('uiEvent', 'paste'));
		return true;
	}
	if (isFlatListItem(parent)) return pasteFitted(view, linesAsRows(lines, schema, flatKind(parent)));
	const paragraphs = lines.map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
	// Into a line with text: the first line joins it, the last carries what followed the caret.
	if (parent.isTextblock && parent.content.size > 0) {
		view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(paragraphs), 1, 1)).scrollIntoView().setMeta('uiEvent', 'paste'));
		return true;
	}
	return pasteFitted(view, paragraphs);
}

/** Every change until every handler (and ProseMirror's own paste or drop) has run is one step. */
function oneStep(label: string) {
	queueMicrotask(beginStep(label));
}

function startPaste(view: EditorView, event: ClipboardEvent): boolean {
	const trace = startPasteTrace(view);
	oneStep('Paste');
	const plain = (plainUntil.get(view) ?? 0) > Date.now();
	plainUntil.delete(view);
	const text = event.clipboardData?.getData('text/plain') ?? '';
	if (!plain || !text || !view.editable) return false;
	trace.took = 'plain';
	pastePlainText(view, text);
	event.preventDefault();
	return true;
}

/** First: the trace, the undo step, and Mod+Shift+V (`plain` in the trace when it pastes). */
export const startHandler: PasteHandler = {
	name: 'start',
	priority: 1000,
	handlePaste: startPaste,
	handleDrop: () => (oneStep('Drag'), false),
};

/** Last: no handler took it, so ProseMirror pastes. */
export const defaultHandler: PasteHandler = {
	name: 'prosemirror',
	priority: -1000,
	handlePaste: (view) => {
		const trace = pasteTrace(view);
		if (trace && trace.took === null) trace.took = 'prosemirror';
		return false;
	},
};
