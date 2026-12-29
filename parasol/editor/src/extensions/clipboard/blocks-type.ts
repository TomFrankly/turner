/**
 * The editor's own clipboard type: the copied blocks as ProseMirror JSON, beside the HTML and the
 * text, so a paste back into an editor loses nothing the HTML can't say (a run of rows that starts
 * nested, attributes no `toDOM` writes). Block ids are left out on the way in, so a pasted copy
 * gets new ones (the normalizer's job) instead of repeating the original's.
 *
 * A paste from an editor with a different schema (a node it doesn't
 * have) falls back to the HTML.
 */
import type { Node as PMNode, Schema } from 'prosemirror-model';

export const BLOCKS_TYPE = 'application/x-parasol-blocks+json';

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; [k: string]: unknown };

/** The blocks as the clipboard type's text. */
export function encodeBlocks(nodes: readonly PMNode[]): string {
	return JSON.stringify({ v: 1, blocks: nodes.map((n) => n.toJSON()) });
}

const IN_HTML = 'data-parasol-blocks';
const escaped = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The HTML with the blocks beside it in an attribute, for a write whose own type a paste event never sees (write.ts). */
export const htmlWithBlocks = (html: string, blocks: string | undefined): string => (blocks ? `<div ${IN_HTML}="${escaped(blocks)}">${html}</div>` : html);

/** The blocks an HTML clipboard carries (`htmlWithBlocks`), or nothing. */
export function blocksInHtml(html: string): string {
	if (!html.includes(IN_HTML)) return '';
	const doc = document.implementation.createHTMLDocument('');
	doc.body.innerHTML = html;
	return doc.querySelector(`[${IN_HTML}]`)?.getAttribute(IN_HTML) ?? '';
}

/**
 * A block's JSON without its `id`, all the way down (an inline node's `id`, a mention's, is what it
 * points at, so it stays), nor the blank lines it was read with (`gap`): pasted, it's a new block there.
 */
function withoutIds(json: Json, schema: Schema): Json {
	const type = schema.nodes[json.type];
	let attrs = json.attrs;
	if (attrs && type?.isBlock && ('id' in attrs || 'gap' in attrs)) {
		const { id: _id, gap: _gap, ...rest } = attrs;
		attrs = rest;
	}
	return { ...json, ...(attrs ? { attrs } : {}), ...(json.content ? { content: json.content.map((c) => withoutIds(c, schema)) } : {}) };
}

/** The clipboard type's text as blocks of `schema`, or null when it isn't ours or doesn't fit. */
export function decodeBlocks(text: string, schema: Schema): PMNode[] | null {
	if (!text) return null;
	try {
		const data = JSON.parse(text) as { v?: number; blocks?: Json[] };
		if (data.v !== 1 || !Array.isArray(data.blocks) || !data.blocks.length) return null;
		return data.blocks.map((b) => {
			const node = schema.nodeFromJSON(withoutIds(b, schema));
			node.check();
			return node;
		});
	} catch {
		return null;
	}
}
