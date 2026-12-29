/**
 * Copy and paste of whole blocks. List rows are flat siblings with a depth, drawn as divs, which
 * other apps (Notion, Google Docs, mail) paste as plain paragraphs. So a copy that covers a whole
 * block, or crosses blocks, writes real nested lists (and the plain blocks other apps already
 * understand) as HTML, and Markdown as its text. Pasting nested lists back gives flat rows again:
 * the schema's `li` rule reads each row's depth from the lists around it. Pasted HTML from
 * elsewhere is fitted to where it lands (the paste extension's `fit` handler).
 *
 * The HTML is html.ts's; the text is Markdown (markdown/write.ts), or bare text with the
 * `markdownText` option off. Mentions are written as the schema draws them, so they paste back as
 * mentions; a box selection's copy (box-select) writes the same. Also written: the editor's own
 * clipboard type (blocks-type.ts), and pictures as pictures (pictures.ts). Left out: data cards,
 * formulas and tables.
 *
 * Moved here from clipboard.ts in the restructure; the paste half went to extensions/paste.
 */
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { runtimeOf, servicesOf } from '../../core/runtime';
import { toMarkdown } from '../../markdown/write';
import { blocksOf, containerAt, holds, outerContainer, type Block, type Container } from '../../model/blocks';
import { depthOf } from '../../model/depth';
import { rebaseFlatListDepths } from '../list';
import { removeSelection } from '../selection-delete';
import { BLOCKS_TYPE, encodeBlocks } from './blocks-type';
import { blocksHtml } from './html';
import { copyPictures, hasPictures } from './pictures';

/** What a copy puts on the clipboard: HTML for other apps, text, and the editor's own type. */
export type ClipboardPayload = { html: string; text: string; blocks?: string };

/** The blocks' text without Markdown: one line per text block, nested blocks indented two spaces a level. */
export function bareText(nodes: readonly PMNode[]): string {
	const lines: string[] = [];
	const walk = (node: PMNode) => {
		if (node.isTextblock) lines.push('  '.repeat(depthOf(node)) + node.textContent);
		else if (node.isLeaf) {
			if (node.type.name === 'image' || node.type.name === 'video') lines.push(String(node.attrs.alt || node.attrs.src || ''));
		} else node.forEach(walk);
	};
	nodes.forEach(walk);
	return lines.join('\n');
}

/**
 * Blocks as HTML for other apps, text (Markdown, or bare text when `markdown` is false), and the
 * editor's own type. The text has no new line at the end.
 */
export function blocksToClipboard(nodes: readonly PMNode[], markdown = true): Required<ClipboardPayload> {
	const doc = nodes[0]?.type.schema.topNodeType;
	const text = !doc ? '' : markdown ? toMarkdown(doc.create(null, Fragment.from(rebaseFlatListDepths([...nodes])))).replace(/\n+$/, '') : bareText(nodes);
	return { html: blocksHtml(nodes), text, blocks: encodeBlocks(nodes) };
}

// ── What a copy covers ──────────────────────────────────────────────────────────────────────

/** The blocks of the innermost container holding both ends (the page, a quote; model/blocks.ts) that a range touches. */
function touched(doc: PMNode, from: number, to: number): Block[] {
	const $from = doc.resolve(from);
	const $to = doc.resolve(to);
	let c: Container | null = containerAt($from);
	while (c && !holds(c, $to)) c = outerContainer(doc, c);
	return c ? blocksOf(c) : [];
}

/** The blocks between `from` and `to` (in the innermost container holding both), the first and last cut to what is selected. */
export function selectedTopLevelNodes(doc: PMNode, from: number, to: number): PMNode[] {
	const out: PMNode[] = [];
	if (from === to) return out;
	touched(doc, from, to).forEach(({ node, pos: start }) => {
		const end = start + node.nodeSize;
		if (to <= start || from >= end) return;
		if (node.isLeaf) return void out.push(node);
		const inStart = start + 1;
		const inEnd = inStart + node.content.size;
		out.push(from <= inStart && to >= inEnd ? node : node.cut(Math.max(0, from - inStart), Math.min(node.content.size, to - inStart)));
	});
	return out;
}

/** A selection inside one block copies its text as usual; one that covers a whole block, or crosses blocks, copies blocks. */
export function selectionCopiesBlocks(doc: PMNode, from: number, to: number): boolean {
	if (from === to) return false;
	let blocks = 0;
	let whole = false;
	touched(doc, from, to).forEach(({ node, pos: start }) => {
		const end = start + node.nodeSize;
		if (to <= start || from >= end) return;
		blocks++;
		whole = node.isLeaf || (from <= start + 1 && to >= start + 1 + node.content.size);
	});
	return blocks > 1 || (blocks === 1 && whole);
}

/** Whether this editor writes Markdown as its plain text (the `markdownText` option, on by default). */
export const writesMarkdown = (view: EditorView | undefined): boolean => (view ? runtimeOf(view.state)?.ctx.options.markdownText : undefined) !== false;

/** Puts blocks on a copy or cut event's clipboard; then, if they hold pictures, the pictures themselves (pictures.ts). */
export function fillClipboard(data: DataTransfer, nodes: PMNode[], view?: EditorView) {
	const payload = blocksToClipboard(nodes, writesMarkdown(view));
	data.clearData();
	data.setData('text/html', payload.html);
	data.setData('text/plain', payload.text);
	try {
		data.setData(BLOCKS_TYPE, payload.blocks);
	} catch {
		/* a browser that takes only the standard types */
	}
	if (hasPictures(nodes)) void copyPictures(nodes, payload, view && servicesOf(view.state).mediaPaths);
}

function copyBlocks(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
	const { state } = view;
	const { from, to } = state.selection;
	if (!event.clipboardData || !selectionCopiesBlocks(state.doc, from, to)) return false;
	event.preventDefault();
	fillClipboard(event.clipboardData, selectedTopLevelNodes(state.doc, from, to), view);
	if (cut && view.editable) view.dispatch(removeSelection(state).scrollIntoView().setMeta('uiEvent', 'cut'));
	return true;
}

/** Copy and cut write blocks for other apps (above); a copy of part of one block stays the browser's own. */
export function buildClipboardPlugin(): Plugin {
	return new Plugin({
		props: {
			handleDOMEvents: {
				copy: (view, event) => copyBlocks(view, event, false),
				cut: (view, event) => copyBlocks(view, event, true),
			},
		},
	});
}
