/**
 * Links: the whole link around a position, setting or removing one from the format bar, `[text](url) `
 * as you type, ⌘K to open the bar's link field (`editLink`), and ⌘-click to open one.
 */
import { InputRule } from 'prosemirror-inputrules';
import { ruleRefused } from '../../core/input-rules';
import { keydownHandler } from 'prosemirror-keymap';
import type { Mark } from 'prosemirror-model';
import { Plugin, TextSelection, type Command, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { attributeOf, attributeWords, withAttribute, withAttributeWord } from '../../markdown/attributes';
import { addMark, removeMark } from '../../model/together';
import { keptHref, safeHref, writtenHref } from './href';

type LinkRun = { from: number; to: number; href: string; attributes: string | null; mark: Mark };

/** The whole link around a position: its range, its address and its attribute block (`{rel="nofollow"}`, or null). */
export function linkAround(state: EditorState, pos: number): LinkRun | null {
	const $pos = state.doc.resolve(pos);
	const link = state.schema.marks.link;
	const parent = $pos.parent;
	if (!parent.inlineContent) return null;
	const start = $pos.start();
	let at = start,
		found: LinkRun | null = null;
	let run: LinkRun | null = null;
	parent.forEach((child) => {
		const mark = link.isInSet(child.marks);
		const end = at + child.nodeSize;
		const attributes = (mark?.attrs.attributes as string | null | undefined) ?? null;
		if (mark && run && run.href === mark.attrs.href && run.attributes === attributes && run.to === at) run.to = end;
		else run = mark ? { from: at, to: end, href: mark.attrs.href as string, attributes, mark } : null;
		if (run && pos >= run.from && pos <= run.to) found = run;
		at = end;
	});
	return found;
}

/** What the first link in a range says beside its address (its attribute block, its title), so a changed address keeps its rel. */
function besideHref(state: EditorState, from: number, to: number): Record<string, unknown> {
	let found: Record<string, unknown> | null = null;
	state.doc.nodesBetween(from, to, (node) => {
		const mark = found ? null : state.schema.marks.link.isInSet(node.marks);
		if (mark && (mark.attrs.attributes || mark.attrs.title)) found = mark.attrs;
	});
	return found ?? {};
}

/**
 * Sets, changes or (with an empty address) removes the link on the selection, or on the link the
 * caret is in. A changed link keeps its attribute block and title. An address that is the link's
 * own already (`cells.md`, `obsidian://…`) leaves the page as it is, and so does one a link can't
 * have (`javascript:…`).
 */
export function setLink(view: EditorView, raw: string) {
	const { state } = view;
	const link = state.schema.marks.link;
	const sel = state.selection;
	const around = sel.empty ? linkAround(state, sel.from) : null;
	const from = around?.from ?? sel.from,
		to = around?.to ?? sel.to;
	if (from === to) return;
	const href = safeHref(raw);
	if (raw.trim() && (!href || raw.trim() === around?.href)) return view.focus();
	const tr = removeMark(state.tr, from, to, link);
	if (href) addMark(tr, from, to, link.create({ ...(around?.mark.attrs ?? besideHref(state, from, to)), href }));
	view.dispatch(tr);
	view.focus();
}

/** A link's options, as WordPress's link settings name them. */
export type LinkOption = 'newTab' | 'nofollow' | 'sponsored';
export type LinkOptions = Record<LinkOption, boolean>;

/** Which options a link's attribute block has on: `target="_blank"`, and `nofollow` and `sponsored` in its `rel`. */
export function linkOptionsOf(attributes: string | null | undefined): LinkOptions {
	const rel = attributeWords(attributes, 'rel');
	return { newTab: attributeOf(attributes, 'target') === '_blank', nofollow: rel.includes('nofollow'), sponsored: rel.includes('sponsored') };
}

/** An attribute block with one option turned on or off; everything else in it stays as written. */
export function withLinkOption(attributes: string | null | undefined, option: LinkOption, on: boolean): string | null {
	if (option === 'newTab') return withAttribute(attributes, 'target', on ? '_blank' : null);
	const rel = attributeWords(attributes, 'rel');
	// `nofollow sponsored`, the order WordPress writes: turned off and on again, a rel reads as it did.
	const before = option === 'nofollow' ? rel.indexOf('sponsored') : -1;
	if (!on || rel.includes(option) || before < 0) return withAttributeWord(attributes, 'rel', option, on);
	return withAttribute(attributes, 'rel', [...rel.slice(0, before), option, ...rel.slice(before)].join(' '));
}

/** Turns an option on or off for the link the caret is in (or the selection starts in): one undo step. */
export function setLinkOption(view: EditorView, option: LinkOption, on: boolean): boolean {
	const { state } = view;
	const link = state.schema.marks.link;
	const around = linkAround(state, state.selection.from);
	if (!around || !('attributes' in (link.spec.attrs ?? {}))) return false;
	const attributes = withLinkOption(around.attributes, option, on);
	if (attributes === around.attributes) return false;
	view.dispatch(state.tr.removeMark(around.from, around.to, link).addMark(around.from, around.to, link.create({ ...around.mark.attrs, attributes })));
	return true;
}

// [text](url) → link (triggered by space after closing paren). Also handles [](url) with empty brackets - uses URL as link text
export const linkRule = () =>
	new InputRule(/\[([^\]]*)\]\(([^)]+)\)\s$/, (state, match, start, end) => {
		const url = match[2].trim();
		const linkText = match[1] || url;
		const isValidUrl = /^(https?:\/\/|mailto:|\/|#)/.test(url);
		if (!isValidUrl && !url.includes('.')) return null;
		const href = safeHref(url);
		if (!href || ruleRefused(state, start, end, 'inline')) return null;
		const { schema } = state;
		const tr = state.tr;
		tr.delete(start, end);
		tr.insert(start, schema.text(linkText, [schema.marks.link.create({ href })]));
		// A space after the link, and the caret after the space
		tr.insert(start + linkText.length, schema.text(' '));
		tr.setSelection(TextSelection.create(tr.doc, start + linkText.length + 1));
		return tr.scrollIntoView();
	});

/**
 * An app's own pages, opened by the app (PageEditor's `linkOpener`): `canOpen` says whether an
 * address is one of them (a path like `/my-post/`, or the site's own address), now or a moment later
 * (a promise, for an app that has to look it up); `open` opens it, `newTab` in a new tab of the
 * app's own. The link card shows Open in new tab for such a link, and ⌘-click and Alt+Enter open it
 * there instead of in a browser tab.
 */
export interface LinkOpener {
	canOpen(href: string): boolean | Promise<boolean>;
	open(href: string, how: { newTab: boolean }): void;
}

/**
 * Opens `href` in a new tab: the app's (its opener takes the address) or else `web()`, the
 * browser's. A later answer is waited for; the browser still counts the click for a few seconds.
 */
export function openInNewTab(href: string, opener: LinkOpener | undefined, web: () => void): void {
	let answer: boolean | Promise<boolean> = false;
	try {
		answer = opener?.canOpen(href) ?? false;
	} catch {
		answer = false;
	}
	if (answer === true) return opener!.open(href, { newTab: true });
	if (answer === false) return web();
	answer.then((yes) => (yes ? opener!.open(href, { newTab: true }) : web()), web);
}

/**
 * A link opens with Cmd or Ctrl held, in a new tab: the app's, for an address its `opener` takes,
 * else the browser's. A plain click puts the caret in it (and shows its bar).
 */
export const linkClickPlugin = (opener: () => LinkOpener | undefined = () => undefined) => {
	// ⌘/Ctrl-press on a link: the browser would put the caret there on mousedown, before ProseMirror
	// sees a click, so the press is taken here (no caret, no focus) and the link opens on its click.
	let pressed: Element | null = null;
	const linkAt = (event: Event) => (event.target as Element | null)?.closest?.('a[href], a[data-href]') ?? null;
	/** The app gets any address it takes (`note://…`); a browser tab only one a page can follow. */
	const openFrom = (a: Element) => {
		const written = writtenHref(a.getAttribute('data-href') ?? a.getAttribute('href'));
		const href = keptHref(written);
		if (written) openInNewTab(written, opener(), () => href && window.open(href, '_blank', 'noopener'));
	};
	return new Plugin({
		props: {
			handleDOMEvents: {
				mousedown(_view, event) {
					pressed = null;
					const a = event.button === 0 && (event.metaKey || event.ctrlKey) ? linkAt(event) : null;
					if (!a) return false;
					pressed = a;
					event.preventDefault();
					return true;
				},
				click(_view, event) {
					const a = linkAt(event);
					if (!pressed || !a || a !== pressed) return false;
					pressed = null;
					event.preventDefault();
					openFrom(a);
					return true;
				},
			},
			handleClick(_view, _pos, event) {
				const a = linkAt(event);
				if (!a) return false;
				const mod = event.metaKey || event.ctrlKey;
				if (mod) openFrom(a);
				event.preventDefault();
				return mod;
			},
		},
	});
};

/**
 * ⌘K, as Notion's: over selected text, or with the caret in a link, asks the host to open its link
 * field (`field()`, read when pressed: PageEditor's format bar). A bare caret elsewhere, code, or no host field: not
 * taken, so the key goes on to the app (its command bar).
 */
export const editLink =
	(field: () => ((view: EditorView) => void) | undefined): Command =>
	(state, dispatch, view) => {
		const sel = state.selection;
		const open = field();
		if (!open || !view || !(sel instanceof TextSelection) || sel.$from.parent.type.spec.code || !state.schema.marks.link) return false;
		if (sel.empty ? !linkAround(state, sel.from) : !state.doc.textBetween(sel.from, sel.to).trim()) return false;
		if (dispatch) open(view);
		return true;
	};

/**
 * ⌘K's binding (`linkKeyPlugin`): a plugin, not the keymap, so that when the editor takes the key
 * it stops it there too. An app's own ⌘K (the catalog's command palette) listens on the window
 * and doesn't look at `defaultPrevented`, so it would open as well. As block-select's Escape.
 */
export function linkKeyPlugin(run: Command): Plugin {
	const keys = keydownHandler({ 'Mod-k': run, 'Mod-K': run });
	return new Plugin({
		props: {
			handleKeyDown(view, event) {
				if (!keys(view, event)) return false;
				event.stopPropagation();
				return true;
			},
		},
	});
}

/**
 * Alt+Enter opens the link the caret or selection is in, in a new tab: the keyboard's ⌘-click (the
 * app's tab for an address `opener` takes). Not taken elsewhere, so the key goes on.
 */
export const openLinkWith =
	(opener: () => LinkOpener | undefined): Command =>
	(state, dispatch) => {
		const { from, to, empty } = state.selection;
		const link = state.schema.marks.link;
		if (!link) return false;
		let href = empty ? linkAround(state, from)?.href : undefined;
		if (!empty)
			state.doc.nodesBetween(from, to, (node) => {
				href ??= link.isInSet(node.marks)?.attrs.href as string | undefined;
			});
		const written = writtenHref(href);
		const safe = safeHref(href);
		if (!written || (!safe && !opener())) return false;
		if (dispatch) openInNewTab(written, opener(), () => safe && window.open(safe, '_blank', 'noopener,noreferrer'));
		return true;
	};
/** Alt+Enter without an app opener: always a browser tab. */
export const openLink: Command = openLinkWith(() => undefined);
