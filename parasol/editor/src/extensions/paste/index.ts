/**
 * Pasting, as one pipeline of handlers in the order they see a paste or a drop (higher first;
 * files, at 940, are the media extension's). Core notes in a trace which handlers were asked and
 * which one took it (`pasteTrace(view)`), and each paste is one undo step:
 *   1000 start         the trace and the undo step; Mod+Shift+V pastes plain text
 *    980 code          into a code block: the text as it is, one fenced block unfenced
 *    970 own-type      the editor's own clipboard type: the copied blocks, new ids
 *    960 external-html every pasted or dropped piece of HTML cleaned before anything reads it
 *    955 html-lists    other apps' list depths and boxes (Google Docs, Slack, Notion, Word)
 *    950 image         emoji pictures, picture-only HTML, dropped text files
 *    290 markdown      links onto a selection or the caret, Markdown text as blocks, lines into a row;
 *                      an address pasted at the caret opens the Paste as menu (url-menu.ts)
 *    280 fit           other apps' HTML fitted to where it lands
 *  -1000 prosemirror   none took it: ProseMirror's own paste (noted in the trace)
 * The block clipboard (300) and box select (400) sit between them, so a box selection's paste and
 * the clipboard's copy come before the text handlers, as before.
 */
import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Extension } from '../../core/extension';
import { pasteFromClipboard } from '../clipboard';
import { codePaste } from './code-paste';
import { externalHtml } from './external-html';
import { fitPaste } from './html-fit';
import { listHtml } from './html-lists';
import { imagePaste } from './image-paste';
import { markdownPaste } from './markdown-paste';
import { ownTypePaste } from './own-type';
import { defaultHandler, markNextPastePlain, markPlainPaste, startHandler } from './plain-paste';
import { urlPastePlugin } from './url-menu';

export { pasteTrace, type PasteTrace } from '../../core/paste-trace';
export { unfence } from './code-paste';
export { listLine, looksLikeMarkdown } from './detect';
export { buildExternalHtmlPlugin, cleanExternalHtml, externalHtmlBody } from './external-html';
export { fittedPasteTransaction, normalizePastedBlocks, pasteFitted } from './fit';
export { buildPasteFitPlugin, dropNotionSpacer, nodesFromHtml } from './html-fit';
export { normalizeListHtml } from './html-lists';
export { buildImagePastePlugin } from './image-paste';
export { readRows } from './list-text';
export { buildMarkdownPastePlugin, handleMarkdownPaste } from './markdown-paste';
export { placeBlocks } from './place';
export { markNextPastePlain, pastePlainText } from './plain-paste';
export { blockFormOf, highlightUrlForm, openUrlPaste, pickUrlForm, URL_FORMS, urlForms, urlPasteKey, urlPasteOf, type UrlForm, type UrlPaste } from './url-menu';

/** Pastes the system clipboard's text as plain text, as Mod+Shift+V does (for a menu's Paste as plain text). */
export function pasteAsPlainText(view: EditorView, onerror?: (message: string) => void): Promise<boolean> {
	markNextPastePlain(view);
	return pasteFromClipboard(view, onerror);
}
export { textToBlocks } from './text-blocks';

export const paste: Extension = {
	name: 'paste',
	// 1000: Mod+Shift+V is marked before any key handling, and left for the browser to paste.
	// 510: the Paste as menu takes its keys (arrows, Enter, Escape) before the open menus and the keymap.
	plugins: () => [
		{ plugin: new Plugin({ props: { handleKeyDown: markPlainPaste } }), priority: 1000 },
		{ plugin: urlPastePlugin(), priority: 510 },
	],
	commands: (ctx) => ({
		'paste.plain': {
			label: 'Paste as plain text',
			keys: ['Mod-Shift-v'],
			run: (_state, _dispatch, view) => !!view && view.editable && (void pasteAsPlainText(view, ctx.options.onerror), true),
		},
	}),
	paste: (ctx) => [startHandler, codePaste, ownTypePaste, externalHtml, listHtml, imagePaste((m) => ctx.options.onerror?.(m)), markdownPaste, fitPaste, defaultHandler],
};
