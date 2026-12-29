/**
 * Where a container's blocks are drawn, measured once per layout: the grip, the drop line,
 * the box and the + line ask on every pointer move, and on a long page measuring every block each
 * time was most of the cost (and finding each block's element by its position, `view.nodeDOM`,
 * which counts the blocks before it, more).
 *
 * A container's boxes are measured together the first time they're asked for and kept until the
 * document changes or the page is laid out again: the editor changes size (checked on every ask,
 * and by a ResizeObserver for changes in between: a picture loading, a section shown, a font). A
 * scroll only moves them all. Blocks with no box (outside a shown section) are null.
 *
 * Lists are by the container's child index, in client coordinates (as `getBoundingClientRect`); a
 * container's head (a toggle's summary, model/blocks.ts) is null, as a block with no box is.
 * `firstAtOrBelow` and `lastAtOrAbove` binary-search them, since blocks are drawn top to bottom.
 *
 * Uses the DOM only when called, so core/ still loads in Node.
 */
import type { Node } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { blockPos, childIndexAt, isBlockNode, type Container } from '../model/blocks';

/** A block's box in client coordinates (as `getBoundingClientRect` gives it). */
export type Box = { top: number; bottom: number; left: number; right: number; width: number; height: number };
/** A block as drawn: where it starts, its element and its box. */
export type DrawnBlock = { pos: number; dom: HTMLElement; rect: Box };

type Cache = {
	doc: Node;
	/** Where the editor was, and its size, when the boxes were measured. */
	top: number;
	left: number;
	width: number;
	height: number;
	lists: Map<number, (DrawnBlock | null)[]>;
	observer: ResizeObserver | null;
};

const caches = new WeakMap<EditorView, Cache>();

/** Forgets every measured box of the editor (the page was laid out again). */
export function forgetRects(view: EditorView): void {
	caches.get(view)?.lists.clear();
}

/** Stops watching the editor's size (its plugin view is going). */
export function dropRects(view: EditorView): void {
	caches.get(view)?.observer?.disconnect();
	caches.delete(view);
}

function cacheOf(view: EditorView): Cache {
	const o = view.dom.getBoundingClientRect();
	let c = caches.get(view);
	if (!c) {
		const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => forgetRects(view)) : null;
		observer?.observe(view.dom);
		c = { doc: view.state.doc, top: o.top, left: o.left, width: o.width, height: o.height, lists: new Map(), observer };
		caches.set(view, c);
	}
	if (c.width !== o.width || c.height !== o.height) {
		c.doc = view.state.doc;
		c.width = o.width;
		c.height = o.height;
		c.lists.clear();
	}
	const dy = o.top - c.top;
	const dx = o.left - c.left;
	if (dy || dx) {
		// Scrolled (or the page moved whole): every box moves with it.
		for (const list of c.lists.values())
			for (const b of list) {
				if (!b) continue;
				b.rect = { ...b.rect, top: b.rect.top + dy, bottom: b.rect.bottom + dy, left: b.rect.left + dx, right: b.rect.right + dx };
			}
	}
	c.top = o.top;
	c.left = o.left;
	if (c.doc !== view.state.doc) {
		if (!carry(view, c)) c.lists.clear();
		c.doc = view.state.doc;
	}
	return c;
}

/**
 * Keeps the page's boxes through an edit inside one of its blocks (typing, then the pointer
 * nudged), when the editor kept its size: the blocks above are where they were, and the ones below
 * too (a line more or less would have changed the editor's height), only further along in the
 * document. The edited block is measured again; boxes inside blocks (a quote's) are measured
 * afresh when asked for. False when the edit was anything else (blocks added, removed or moved).
 */
function carry(view: EditorView, c: Cache): boolean {
	const was = c.doc;
	const doc = view.state.doc;
	const page = c.lists.get(0);
	if (was.childCount !== doc.childCount) return false;
	const from = was.content.findDiffStart(doc.content);
	if (from === null) return true;
	const end = was.content.findDiffEnd(doc.content);
	if (!end) return false;
	// The block the edit was in: it began and ended inside it, in the document before and after.
	const index = Math.min(childIndexAt(was, from), was.childCount - 1);
	const start = blockPos(was, index);
	const grew = doc.child(index).nodeSize - was.child(index).nodeSize;
	if (from <= start || end.a >= start + was.child(index).nodeSize || end.b >= start + doc.child(index).nodeSize) return false;
	// Lists inside blocks, by where their container's content starts: kept above the edit, measured again below it.
	for (const key of [...c.lists.keys()]) if (key !== 0 && key > start) c.lists.delete(key);
	if (!page || page.length !== doc.childCount) return true;
	const kept: (DrawnBlock | null)[] = page.slice(0, index);
	const edited = page[index];
	const dom = edited ? view.nodeDOM(start) : null;
	const r = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
	kept.push(dom instanceof HTMLElement && r && (r.width || r.height) && isBlockNode(doc.child(index)) ? { pos: start, dom, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } } : null);
	for (let i = index + 1; i < page.length; i++) {
		const b = page[i];
		// A block below drawn again (its decorations changed): measure the page afresh.
		if (b && !b.dom.isConnected) return false;
		kept.push(b && { pos: b.pos + grew, dom: b.dom, rect: b.rect });
	}
	c.lists.set(0, kept);
	return true;
}

type Desc = { node: Node | null; dom: globalThis.Node; nodeDOM?: globalThis.Node; parent?: Desc; contentDOM?: HTMLElement | null };
const descOf = (el: globalThis.Node | null | undefined): Desc | undefined => (el as unknown as { pmViewDesc?: Desc } | null)?.pmViewDesc;

/**
 * A container's blocks' elements, in order (null where one isn't drawn as an element), read off the
 * container's element in one pass, instead of `view.nodeDOM` for each block. Uses ProseMirror's
 * view descriptions (`pmViewDesc`, internal); falls back to `nodeDOM` if they don't match the document.
 */
function elementsOf(view: EditorView, c: Container): (HTMLElement | null)[] {
	const out: (HTMLElement | null)[] = new Array(c.node.childCount).fill(null);
	const outer = c.depth === 0 ? view.dom : view.nodeDOM(c.start - 1);
	const desc = descOf(outer);
	const content = desc?.contentDOM ?? null;
	if (desc && content) {
		let i = 0;
		for (let el = content.firstChild; el && i < out.length; el = el.nextSibling) {
			const d = descOf(el);
			// Widgets and other drawing between the blocks are passed over.
			if (!d || d.parent !== desc || !d.node) continue;
			if (d.node !== c.node.child(i)) break;
			const dom = d.nodeDOM ?? d.dom;
			out[i++] = dom instanceof HTMLElement ? dom : null;
		}
		if (i === out.length) return out;
	}
	let pos = c.start;
	for (let i = 0; i < out.length; i++) {
		const dom = view.nodeDOM(pos);
		out[i] = dom instanceof HTMLElement ? dom : null;
		pos += c.node.child(i).nodeSize;
	}
	return out;
}

/** The container's blocks as drawn, by child index (null for one with no box), in client coordinates. */
export function drawnBlocks(view: EditorView, c: Container): readonly (DrawnBlock | null)[] {
	const cache = cacheOf(view);
	let list = cache.lists.get(c.start);
	if (list && list.length === c.node.childCount) return list;
	const els = elementsOf(view, c);
	list = new Array(els.length);
	let pos = c.start;
	for (let i = 0; i < els.length; i++) {
		const dom = els[i];
		const r = dom?.getBoundingClientRect();
		// A container's head (a toggle's summary) is the container block's, never a block of its own.
		list[i] = dom && r && (r.width || r.height) && isBlockNode(c.node.child(i)) ? { pos, dom, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height } } : null;
		pos += c.node.child(i).nodeSize;
	}
	cache.lists.set(c.start, list);
	return list;
}

/**
 * The first index from which `below(block)` holds, by binary search (it must hold for every drawn
 * block after one it holds for: blocks are drawn top to bottom), passing over null blocks;
 * `list.length` when it holds for none.
 */
export function firstWhere(list: readonly (DrawnBlock | null)[], below: (b: DrawnBlock) => boolean): number {
	let lo = 0;
	let hi = list.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		// A block with no box: the next one that has one stands in.
		let m = mid;
		while (m < hi && !list[m]) m++;
		if (m === hi) hi = mid;
		else if (below(list[m]!)) hi = mid;
		else lo = m + 1;
	}
	// Null blocks just before the answer: the answer is the drawn block itself.
	while (lo < list.length && !list[lo]) lo++;
	return lo;
}
