/**
 * Links the app knows are broken: a link to a post that's gone, or one the app's link
 * checker flagged. The app hands the editor the addresses and why (`setBrokenLinks(view, { href:
 * reason })`, or PageEditor's `brokenLinks`), and each link to one of them gets a quiet broken
 * look: a dotted underline in the destructive colour and a small icon after it whose tooltip says
 * why. Only decorations: the document, its JSON and its Markdown don't change, and nothing is an
 * undo step. Addresses are compared as stored on the link (`/old-post/`, `https://…`).
 *
 * The icon's tooltip goes through the page UI's tooltip system (`brokenLinkTip`, PageEditor gives
 * the kit's); without one the icon still names the reason to a screen reader.
 */
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, type EditorView } from 'prosemirror-view';
import { decorateAll, forView, redecorate, type BlockDecorations } from '../../core/decorations';
import { nodesIn } from '../../model/blocks';

/** Broken addresses, each with why ('' says only that it's broken). */
export type BrokenLinks = Record<string, string> | ReadonlyMap<string, string>;

type BrokenState = { links: ReadonlyMap<string, string>; set: BlockDecorations | undefined };

export const brokenLinksKey = new PluginKey<BrokenState>('broken-links');

/** What the icon's tooltip says when the app gave no reason. */
export const BROKEN_LINK = 'Broken link';

/** Lucide's `link-2-off`, as an SVG string (a widget is plain DOM: it can't mount ParasolIcon). */
const BROKEN_SVG =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17H7A5 5 0 0 1 7 7"/><path d="M15 7h2a5 5 0 0 1 4 8"/><line x1="8" x2="12" y1="12" y2="12"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';

const asMap = (links: BrokenLinks | null | undefined): ReadonlyMap<string, string> => (!links ? new Map() : links instanceof Map ? links : new Map(Object.entries(links as Record<string, string>)));

const sameLinks = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** Marks the links to these addresses as broken (null or {} for none). No undo step. */
export function setBrokenLinks(view: EditorView, links: BrokenLinks | null): void {
	const next = asMap(links);
	const now = brokenLinksKey.getState(view.state);
	if (!now || sameLinks(now.links, next)) return;
	view.dispatch(view.state.tr.setMeta(brokenLinksKey, next).setMeta('addToHistory', false));
}

/** Why the link to `href` is broken, or null when it isn't marked broken. */
export function brokenReason(state: EditorState, href: string | null | undefined): string | null {
	if (!href) return null;
	const reason = brokenLinksKey.getState(state)?.links.get(href);
	return reason === undefined ? null : reason || BROKEN_LINK;
}

/** A tooltip on an element, returning its clean-up (the page UI's tooltip system). */
export type LinkTip = (el: HTMLElement, text: string) => (() => void) | void;

function iconWidget(reason: string, tip: LinkTip | undefined) {
	const cleanups = new WeakMap<HTMLElement, () => void>();
	return {
		toDOM: () => {
			const el = document.createElement('span');
			el.className = 'pm-link-broken-icon';
			el.contentEditable = 'false';
			el.setAttribute('role', 'img');
			el.setAttribute('aria-label', reason === BROKEN_LINK ? BROKEN_LINK : `${BROKEN_LINK}: ${reason}`);
			el.innerHTML = BROKEN_SVG;
			const off = tip?.(el, reason);
			if (typeof off === 'function') cleanups.set(el, off);
			return el;
		},
		destroy: (el: globalThis.Node) => {
			cleanups.get(el as HTMLElement)?.();
		},
	};
}

/** The decorations for the textblocks in a span: each run of text linked to a broken address. */
function build(links: ReadonlyMap<string, string>, tip: LinkTip | undefined) {
	return (doc: Node, span: { from: number; to: number }): Decoration[] => {
		const out: Decoration[] = [];
		if (!links.size) return out;
		const link = doc.type.schema.marks.link;
		if (!link) return out;
		nodesIn(doc, span.from, span.to, (block, pos) => {
			if (!block.isTextblock) return true;
			let run: { href: string; from: number; to: number } | null = null;
			const end = () => {
				if (!run) return;
				const reason = links.get(run.href) || BROKEN_LINK;
				out.push(Decoration.inline(run.from, run.to, { class: 'pm-link-broken', 'data-broken-link': '' }));
				const w = iconWidget(reason, tip);
				out.push(Decoration.widget(run.to, w.toDOM, { side: -1, key: `broken:${run.href}:${reason}`, ignoreSelection: true, marks: [], destroy: w.destroy }));
				run = null;
			};
			block.forEach((child, offset) => {
				const href = child.isText ? child.marks.find((m) => m.type === link)?.attrs.href : undefined;
				const from = pos + 1 + offset;
				if (typeof href === 'string' && links.has(href)) {
					if (run && run.href === href && run.to === from) run.to = from + child.nodeSize;
					else {
						end();
						run = { href, from, to: from + child.nodeSize };
					}
				} else end();
			});
			end();
			return false;
		});
		return out;
	};
}

/** The plugin: holds the broken addresses and draws their links. */
export function brokenLinksPlugin(tip?: LinkTip): Plugin<BrokenState> {
	return new Plugin<BrokenState>({
		key: brokenLinksKey,
		state: {
			init: () => ({ links: new Map(), set: undefined }),
			apply(tr, value, _old, state) {
				const next = tr.getMeta(brokenLinksKey) as ReadonlyMap<string, string> | undefined;
				if (next) return { links: next, set: next.size ? decorateAll(state.doc, build(next, tip)) : undefined };
				if (!tr.docChanged || !value.set) return value;
				return { links: value.links, set: redecorate(value.set, tr, build(value.links, tip)) };
			},
		},
		props: {
			// None on this page is no change to it: ProseMirror would show a picture at its start as selected.
			decorations: (state) => {
				const set = brokenLinksKey.getState(state)?.set;
				return set?.filled ? forView(set) : null;
			},
		},
	});
}
