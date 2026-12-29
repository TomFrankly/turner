/**
 * A paste into a code block is its text, as it is: no Markdown, no links, no HTML. A paste that is
 * one fenced block (```js … ```) drops its fences, and an empty code block takes the fence's
 * language when it has a `language` attribute. Its tabs become the indent unit's spaces (the code
 * defaults' tab size; not in a Makefile or Go, where a tab means something). First of the
 * text handlers: the pipeline starts with code.
 */
import type { EditorView } from 'prosemirror-view';
import type { PasteHandler } from '../../core/extension';
import { codeDefaultsOf, tabsToSpaces } from '../code';

/** The text inside one fenced block, and its language; null when the text isn't one. */
export function unfence(text: string): { body: string; language: string } | null {
	const m = /^\s*(`{3,}|~{3,})[ \t]*([^\s`]*)[^\n]*\n([\s\S]*?)\n?[ \t]*\1[`~]*\s*$/.exec(text);
	return m ? { body: m[3], language: m[2].toLowerCase() } : null;
}

function pasteIntoCode(view: EditorView, event: ClipboardEvent): boolean {
	const { $from } = view.state.selection;
	const block = $from.parent;
	if (!block.type.spec.code) return false;
	const plain = event.clipboardData?.getData('text/plain') ?? '';
	if (!plain) return false;
	const fenced = unfence(plain.replace(/\r\n?/g, '\n'));
	const text = fenced ? fenced.body : plain.replace(/\r\n?/g, '\n');
	const { tabSize } = codeDefaultsOf(view.state);
	const tr = view.state.tr.insertText(tabsToSpaces(text, tabSize, String(block.attrs.language || fenced?.language || '')));
	const attrs = block.type.spec.attrs;
	if (fenced?.language && block.content.size === 0 && attrs && 'language' in attrs && !block.attrs.language) {
		tr.setNodeAttribute($from.before(), 'language', fenced.language);
	}
	view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'paste'));
	event.preventDefault();
	return true;
}

export const codePaste: PasteHandler = { name: 'code', priority: 980, handlePaste: pasteIntoCode };
