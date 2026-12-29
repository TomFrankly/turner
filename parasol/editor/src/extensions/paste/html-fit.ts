/**
 * Pasted HTML from another app (with formatting of its own) is fitted to where it lands. Runs after
 * the Markdown paste, which takes links and Markdown text first. The editor's own copy of part of a
 * block (`data-pm-slice`) and pastes into code keep ProseMirror's handling.
 *
 * The paste half of the clipboard, kept apart so the clipboard extension only writes. Notion's
 * spacer paragraph is dropped.
 */
import { DOMParser, type Node as PMNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { PasteHandler } from '../../core/extension';
import { externalHtmlBody } from './external-html';
import { pasteFitted } from './fit';

/** HTML from another app as blocks, read the way the editor reads a paste. */
export function nodesFromHtml(view: EditorView, html: string): PMNode[] {
	// The paste handlers' cleanups (external-html.ts, emoji in image-paste.ts) run as for ProseMirror's own paste.
	view.someProp('transformPastedHTML', (f) => {
		html = f(html, view);
	});
	const parser = view.someProp('clipboardParser') ?? view.someProp('domParser') ?? DOMParser.fromSchema(view.state.schema);
	const nodes: PMNode[] = [];
	parser.parseSlice(externalHtmlBody(html)).content.forEach((n) => nodes.push(n));
	return nodes;
}

/** HTML copied from Notion. */
const fromNotion = (html: string) => /notion|data-block-id=|data-content-editable-leaf=|data-token-index=/i.test(html);

/**
 * Notion puts an empty paragraph under the first block of a copy; it goes when something with
 * text follows it.
 */
export function dropNotionSpacer(nodes: PMNode[]): PMNode[] {
	if (nodes.length < 3) return nodes;
	const [first, second, ...rest] = nodes;
	const empty = (n: PMNode) => !n.textContent.trim() && n.isTextblock;
	if (second.type.name !== 'paragraph' || !empty(second) || empty(first) || !rest.some((n) => !empty(n))) return nodes;
	return [first, ...rest];
}

function pasteFittedHtml(view: EditorView, event: ClipboardEvent): boolean {
	const html = event.clipboardData?.getData('text/html') ?? '';
	if (!html || /data-pm-slice/.test(html) || view.state.selection.$from.parent.type.spec.code) return false;
	const read = nodesFromHtml(view, html);
	const nodes = fromNotion(html) ? dropNotionSpacer(read) : read;
	if (!nodes.length || !pasteFitted(view, nodes)) return false;
	event.preventDefault();
	return true;
}

export const fitPaste: PasteHandler = { name: 'fit', priority: 280, handlePaste: pasteFittedHtml };

/** The handler as a plugin of its own (the old clipboard.ts export). */
export const buildPasteFitPlugin = (): Plugin => new Plugin({ props: { handlePaste: pasteFittedHtml } });
