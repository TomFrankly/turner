/**
 * Reveal: scroll to a place in the page and mark it for a moment, for an app pointing at something
 * from outside the editor (a link checker's "Jump to", a search result, a comment). The target is a
 * position, the nth block of the page, or a link or picture by its address. The place is centred
 * (scroll.ts), selected, and marked with `data-reveal` (editor-doc.css) once the scroll ends.
 *
 *   editor.reveal({ href: 'https://example.com' })   // PageEditor's handle
 *   revealIn(pageElement, { href: (h) => h.includes('example.com'), nth: 1 })
 *
 * For tools such as a link checker, which would otherwise look for the element by its address
 * themselves.
 */
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { scrollToPos } from './scroll';

/** A position, the nth top-level block (from 0), or the nth link, picture, clip or embed with an address (from 0). */
export type RevealTarget = number | { block: number } | { href: string | ((href: string) => boolean); nth?: number };

/** How long the mark stays once the scroll ends, in ms (editor-doc.css's pm-reveal). */
export const REVEAL_MS = 2400;

/** A place in the page: a range of text, or (`node`) the node from `from` to `to`. */
export type Found = { from: number; to: number; node: boolean };

const ADDRESS: Record<string, string> = { image: 'src', video: 'src', embed: 'href' };

/** Where a target is in the document, or null when it isn't there. */
export function findTarget(view: EditorView, target: RevealTarget): Found | null {
	const { doc } = view.state;
	if (typeof target === 'number') {
		if (target < 0 || target > doc.content.size) return null;
		return { from: target, to: target, node: false };
	}
	if ('block' in target) {
		if (target.block < 0 || target.block >= doc.childCount) return null;
		let pos = 0;
		for (let i = 0; i < target.block; i++) pos += doc.child(i).nodeSize;
		return { from: pos, to: pos + doc.child(target.block).nodeSize, node: true };
	}
	const want = target.href;
	const is = typeof want === 'string' ? (href: string) => href === want : want;
	const link = view.state.schema.marks.link;
	const hits: Found[] = [];
	doc.descendants((node, pos) => {
		const attr = ADDRESS[node.type.name];
		if (attr && typeof node.attrs[attr] === 'string' && is(node.attrs[attr])) hits.push({ from: pos, to: pos + node.nodeSize, node: true });
		const mark = link && node.isText ? link.isInSet(node.marks) : null;
		if (!mark || !is(mark.attrs.href as string)) return;
		const last = hits[hits.length - 1];
		// One link split by other marks is one hit.
		if (last && !last.node && last.to === pos) last.to = pos + node.nodeSize;
		else hits.push({ from: pos, to: pos + node.nodeSize, node: false });
	});
	return hits[Math.min(Math.max(target.nth ?? 0, 0), hits.length - 1)] ?? null;
}

const markKey = new PluginKey<DecorationSet>('reveal');

/**
 * The mark, as a decoration: the page redraws a link's element when the selection moves into it,
 * so an attribute set on the element itself would be lost.
 */
export const revealPlugin = () =>
	new Plugin<DecorationSet>({
		key: markKey,
		state: {
			init: () => DecorationSet.empty,
			apply(tr, marked) {
				const meta = tr.getMeta(markKey) as Found | 'clear' | undefined;
				if (meta === 'clear') return DecorationSet.empty;
				if (meta) {
					const attrs = { 'data-reveal': '' };
					const mark = meta.node ? Decoration.node(meta.from, meta.to, attrs) : meta.from < meta.to ? Decoration.inline(meta.from, meta.to, attrs) : null;
					return mark ? DecorationSet.create(tr.doc, [mark]) : DecorationSet.empty;
				}
				return tr.docChanged ? marked.map(tr.mapping, tr.doc) : marked;
			},
		},
		props: { decorations: (state) => markKey.getState(state) },
	});

/**
 * Marks the place (or, for a bare position, its block) for a moment, `after` ms from now (once the
 * scroll has ended). Footnote jumps use it too (extensions/footnote).
 */
export function markPlace(view: EditorView, found: Found, after: number) {
	if (!markKey.getState(view.state)) return;
	const $pos = view.state.doc.resolve(found.from);
	// top-level-ok: a bare position marks the page's block around it, the unit `{ block: n }` counts
	const place = !found.node && found.from === found.to && $pos.depth ? { from: $pos.before(1), to: $pos.after(1), node: true } : found;
	const send = (meta: Found | 'clear') => !view.isDestroyed && markKey.getState(view.state) && view.dispatch(view.state.tr.setMeta(markKey, meta).setMeta('addToHistory', false));
	setTimeout(() => send(place), after);
	setTimeout(() => send('clear'), after + REVEAL_MS);
}

/** Scrolls to the target, selects it and marks it for a moment. False when it isn't in the page. */
export function reveal(view: EditorView, target: RevealTarget): boolean {
	const found = findTarget(view, target);
	if (!found || view.isDestroyed) return false;
	const { doc } = view.state;
	const node = found.node ? doc.nodeAt(found.from) : null;
	// A picture or a clip is selected whole; a block gets the caret at its start; a link is selected.
	const selection = node?.isAtom ? NodeSelection.create(doc, found.from) : node ? Selection.near(doc.resolve(found.from + 1)) : TextSelection.create(doc, found.from, found.to);
	view.dispatch(view.state.tr.setSelection(selection));
	view.focus();
	const ms = Math.max(0, scrollToPos(view, found.from, { mode: 'centre', animate: true }));
	// Once the page has stopped moving, so the eye catches it.
	markPlace(view, found, ms);
	return true;
}

const views = new WeakMap<Element, EditorView>();

/** Lets `revealIn` find this editor from its page (PageEditor does this). Returns the undo. */
export function registerRevealable(view: EditorView): () => void {
	views.set(view.dom, view);
	return () => views.delete(view.dom);
}

/** `reveal` in the first editor inside an element (the app's page), for code that holds no handle. */
export function revealIn(root: ParentNode, target: RevealTarget): boolean {
	for (const dom of root.querySelectorAll('.ProseMirror')) {
		const view = views.get(dom);
		if (view && findTarget(view, target)) return reveal(view, target);
	}
	return false;
}
