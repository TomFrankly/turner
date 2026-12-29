/**
 * Blocks as HTML for other apps, written as a string from the schema's own `toDOM` specs
 * (every block that isn't a list row pastes back exactly), so it needs no DOM.
 * Flat list rows become real nested lists, which other apps (Notion, Google Docs, mail) understand.
 *
 * Pictures and clips carry their stored path in
 * `data-src`, a loop clip is a muted autoplaying video, and blocks that hold blocks (a quote, a callout, a toggle)
 * write the blocks inside them. Containers are found by shape, not by name, so a host's own
 * container works too; one that needs more can give its node spec a `clipboardHTML(node, inner)`.
 * Split out of clipboard.ts.
 */
import type { DOMOutputSpec, Mark, Node as PMNode } from 'prosemirror-model';
import { flatDepth, flatKind, isFlatListItem } from '../list';
import { mediaUrl } from '../media';

/** A node spec's own clipboard HTML, given the HTML of the blocks inside it. */
export type ClipboardHTML = (node: PMNode, inner: string) => string;

export const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');
const VOID = new Set(['br', 'hr', 'img', 'input']);

/** A stored address as one another app can load: relative paths against the page. The schema's rules map it back (mediaPath). */
export function absolute(src: string): string {
	const url = mediaUrl(src);
	try {
		return typeof location === 'undefined' ? url : new URL(url, location.href).href;
	} catch {
		return url;
	}
}

/** A `toDOM` spec as HTML, with `hole` where its content goes. */
export function specHtml(spec: DOMOutputSpec, hole: string): string {
	if (typeof spec === 'string') return escapeText(spec);
	if (!Array.isArray(spec)) return '';
	const [tagRaw, ...rest] = spec as readonly unknown[];
	const tag = String(tagRaw).replace(/^\S+ /, '');
	let attrs = '';
	let start = 0;
	const maybeAttrs = rest[0];
	if (maybeAttrs && typeof maybeAttrs === 'object' && !Array.isArray(maybeAttrs)) {
		for (const [k, v] of Object.entries(maybeAttrs as Record<string, unknown>)) if (v != null && v !== false) attrs += v === '' ? ` ${k}` : ` ${k}="${escapeAttr(String(v))}"`;
		start = 1;
	}
	if (VOID.has(tag)) return `<${tag}${attrs}>`;
	let inner = '';
	for (const child of rest.slice(start)) inner += child === 0 ? hole : specHtml(child as DOMOutputSpec, hole);
	return `<${tag}${attrs}>${inner}</${tag}>`;
}

function markHtml(mark: Mark, inner: string): string {
	const spec = mark.type.spec.toDOM?.(mark, true);
	return spec ? specHtml(spec, inner) : inner;
}

/** A block's inline content as HTML, each mark around its text. */
export function inlineHtml(node: PMNode): string {
	let out = '';
	node.forEach((child) => {
		const spec = child.isText || child.type.name === 'hard_break' ? null : child.type.spec.toDOM?.(child);
		let html = child.isText ? escapeText(child.text ?? '') : child.type.name === 'hard_break' ? '<br>' : spec ? specHtml(spec, '') : escapeText(child.textContent);
		for (let i = child.marks.length - 1; i >= 0; i--) html = markHtml(child.marks[i], html);
		out += html;
	});
	return out;
}

/** A picture or a clip, loadable anywhere, with the stored path beside it for a paste back. */
function mediaHtml(node: PMNode): string {
	const src = String(node.attrs.src);
	const at = `src="${escapeAttr(absolute(src))}" data-src="${escapeAttr(src)}"`;
	const alt = escapeAttr(String(node.attrs.alt ?? ''));
	if (node.type.name === 'image') {
		// Its width and caption ride along for a paste back; other apps see the picture.
		const width = node.attrs.width == null ? '' : ` data-width="${escapeAttr(String(node.attrs.width))}"`;
		const caption = node.attrs.caption ? ` data-caption="${escapeAttr(String(node.attrs.caption))}"` : '';
		const block = typeof node.attrs.attributes === 'string' ? ` data-attributes="${escapeAttr(node.attrs.attributes.trim())}"` : '';
		return `<img ${at} alt="${alt}"${width}${caption}${block} referrerpolicy="no-referrer">`;
	}
	// A loop clip plays like a moving picture, as it does on the page.
	if (node.attrs.loop) return `<video ${at} aria-label="${alt}" autoplay loop muted playsinline></video>`;
	return `<video ${at} controls></video>`;
}

/** Blocks that hold blocks: a quote, a callout, a toggle. */
const holdsBlocks = (node: PMNode) => !node.isTextblock && !node.isLeaf && !!node.firstChild?.isBlock;

/** One block that isn't a list row, as the schema draws it (so it pastes back exactly). */
export function blockHtml(node: PMNode): string {
	if (node.type.name === 'image' || node.type.name === 'video') return mediaHtml(node);
	// Code keeps its text as it is.
	if (node.type.name === 'code_block') return `<pre><code>${escapeText(node.textContent)}</code></pre>`;
	const own = node.type.spec.clipboardHTML as ClipboardHTML | undefined;
	if (own) return own(node, holdsBlocks(node) ? blocksHtml(childrenOf(node)) : inlineHtml(node));
	const spec = node.type.spec.toDOM?.(node);
	if (!spec) return '';
	if (holdsBlocks(node)) return specHtml(spec, blocksHtml(childrenOf(node)));
	return specHtml(spec, node.isTextblock ? inlineHtml(node) : '');
}

const childrenOf = (node: PMNode) => {
	const out: PMNode[] = [];
	node.forEach((child) => out.push(child));
	return out;
};

type Level = { tag: 'ul' | 'ol'; kind: string; start?: number; items: { html: string; sub: Level[] }[] };

/**
 * A run of flat rows as nested lists. A row one level deeper goes in a list inside the row above
 * it; a change of kind at the same depth starts a new list. A run that starts deep gets empty
 * rows to hang from.
 */
export function listRunHtml(run: PMNode[]): string {
	const min = Math.min(...run.map(flatDepth));
	const top: Level[] = [];
	/** The open list at each depth. */
	const open: Level[] = [];
	const holder = (depth: number): Level[] => {
		if (depth === 0) return top;
		const parent = open[depth - 1] ?? listAt(depth - 1, 'bullet');
		if (!parent.items.length) parent.items.push({ html: '', sub: [] });
		return parent.items[parent.items.length - 1].sub;
	};
	const listAt = (depth: number, kind: string): Level => {
		const current = open[depth];
		if (current && current.kind === kind) return current;
		const level: Level = { tag: kind === 'ordered' ? 'ol' : 'ul', kind, items: [] };
		holder(depth).push(level);
		open[depth] = level;
		open.length = depth + 1;
		return level;
	};
	for (const node of run) {
		const depth = flatDepth(node) - min;
		open.length = Math.min(open.length, depth + 1);
		const kind = flatKind(node);
		const box = kind === 'todo' ? `<input type="checkbox"${node.attrs.checked ? ' checked' : ''}>` : '';
		const list = listAt(depth, kind);
		if (!list.items.length && kind === 'ordered' && typeof node.attrs.start === 'number') list.start = node.attrs.start;
		list.items.push({ html: box + inlineHtml(node), sub: [] });
	}
	const write = (levels: Level[]): string => levels.map((l) => `<${l.tag}${l.start === undefined ? '' : ` start="${l.start}"`}>${l.items.map((it) => `<li>${it.html}${write(it.sub)}</li>`).join('')}</${l.tag}>`).join('');
	return write(top);
}

/** Blocks as HTML: runs of list rows as nested lists, the rest as the schema draws them. */
export function blocksHtml(nodes: readonly PMNode[]): string {
	let html = '';
	for (let i = 0; i < nodes.length; ) {
		if (isFlatListItem(nodes[i])) {
			const run: PMNode[] = [];
			while (i < nodes.length && isFlatListItem(nodes[i])) run.push(nodes[i++]);
			html += listRunHtml(run);
		} else html += blockHtml(nodes[i++]);
	}
	return html;
}
