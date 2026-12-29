/**
 * What the two floating menus need to know, as plain state the Svelte host draws:
 *  - the format bar over a text selection (and over a link the caret is in), and
 *  - the `/` menu for inserting or turning a block, and
 *  - the `@` menu for mentioning a thing or a date (extensions/mention),
 *  - the Paste as menu after a pasted address (extensions/paste/url-menu.ts).
 *
 * Each keeps the usual behavior (a bar that follows the selection, a `/` menu filtered as you
 * type, Enter to pick, Escape to dismiss) in a few lines.
 *
 * Moved here from menus.ts in the restructure: the `/` menu's rows now come from the
 * extensions (`slashItems`) and the host; the commands they run live with the extension each makes.
 */
import type { MarkType } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { SlashItem } from '../../core/extension';
import { servicesOf, slashItemsOf } from '../../core/runtime';
import { inStep, joinStep } from '../history';
import { barGate, type BarGate } from './bar-timing';
import { fitsLine, rankSlash, SLASH_QUERY } from './slash-rank';
import { linkAround } from '../link';
import { insertMention, insertMentionLink, type MentionHit } from '../mention';
import { urlPasteOf, type UrlPaste } from '../paste';

export interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}
export interface BarState {
	/** Where the selection is, in viewport pixels. */
	box: Box;
	/** The marks on all of the selection. */
	active: Record<string, boolean>;
	/** The link at the selection, if there is one. */
	href: string | null;
	/** That link's attribute block as written (`{rel="nofollow"}`), or null. */
	attributes: string | null;
	/** True when there is only a caret, resting in a link. */
	caretInLink: boolean;
}
export interface SlashState {
	/** `/` blocks or `@` mentions. */
	kind: 'block' | 'mention';
	/** What opened a mention menu: `@`, or `[[` (Link to page: the app's things, no dates). */
	trigger?: '@' | '[[';
	box: Box;
	query: string;
	/** Where the `/` is, and where what was typed after it ends. */
	from: number;
	to: number;
}
/** The Paste as menu after a pasted address (extensions/paste/url-menu.ts), and where the address is. */
export interface UrlMenuState extends UrlPaste {
	box: Box;
}
export interface MenuState {
	bar: BarState | null;
	slash: SlashState | null;
	url: UrlMenuState | null;
}

/**
 * A mark is on when all of the selection has it: text it could go on but doesn't have
 * it turns it off, as in Notion and Google Docs. Spaces alone don't count, the same as `toggle`
 * (prosemirror-commands' toggleMark), so the button says what pressing it would do.
 */
export const markActive = (state: EditorState, type: MarkType) => {
	const { from, $from, to, empty } = state.selection;
	if (empty) return !!type.isInSet(state.storedMarks || $from.marks());
	let some = false;
	let missing = false;
	state.doc.nodesBetween(from, to, (node, pos, parent) => {
		if (missing || !node.isInline || !parent?.type.allowsMarkType(type)) return !missing;
		if (type.isInSet(node.marks)) some = true;
		else if (!(node.isText && /^\s*$/.test(node.textBetween(Math.max(0, from - pos), Math.min(node.nodeSize, to - pos))))) missing = true;
		return !missing;
	});
	return some && !missing;
};

const boxOf = (view: EditorView, from: number, to: number): Box => {
	const a = view.coordsAtPos(from), b = view.coordsAtPos(to, -1);
	return { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) };
};

type BarAt = { sel: TextSelection; link: ReturnType<typeof linkAround> };

/** Whether the selection has a format bar, and over what: read without measuring anything. */
function barAt(view: EditorView): BarAt | null {
	const sel = view.state.selection;
	if (!(sel instanceof TextSelection) || !view.hasFocus()) return null;
	if (sel.$from.parent.type.spec.code) return null;
	const link = linkAround(view.state, sel.from);
	if (sel.empty && !link) return null;
	return { sel, link };
}

function barOf(view: EditorView, { sel, link }: BarAt): BarState {
	const { state } = view;
	const active: Record<string, boolean> = {};
	for (const [name, type] of Object.entries(state.schema.marks)) active[name] = markActive(state, type);
	return { box: sel.empty && link ? boxOf(view, link.from, link.to) : boxOf(view, sel.from, sel.to), active, href: link?.href ?? null, attributes: link?.attributes ?? null, caretInLink: sel.empty };
}

/** The format bar for the selection now, without waiting for it to settle (a menu's Add link opens its field). */
export function barState(view: EditorView): BarState | null {
	const at = barAt(view);
	return at && barOf(view, at);
}

const px = (a: number, b: number) => Math.round(a) === Math.round(b);
/** Two format bars that draw the same: the box to the whole pixel, the marks and the link. */
export function sameBar(a: BarState | null, b: BarState | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	if (a.href !== b.href || a.attributes !== b.attributes || a.caretInLink !== b.caretInLink) return false;
	if (!px(a.box.left, b.box.left) || !px(a.box.right, b.box.right) || !px(a.box.top, b.box.top) || !px(a.box.bottom, b.box.bottom)) return false;
	const ka = Object.keys(a.active);
	return ka.length === Object.keys(b.active).length && ka.every((k) => a.active[k] === b.active[k]);
}

/** The Paste as menu, while the editor has focus, under the pasted link or block. */
function urlState(view: EditorView): UrlMenuState | null {
	const open = urlPasteOf(view.state);
	if (!open || !view.hasFocus()) return null;
	if (open.form !== 'url') {
		const dom = view.nodeDOM(open.at);
		if (!(dom instanceof HTMLElement)) return null;
		const r = dom.getBoundingClientRect();
		return { ...open, box: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } };
	}
	return { ...open, box: boxOf(view, open.at, Math.min(open.at + open.label.length, view.state.doc.content.size)) };
}

/** `[[words` right before the caret, anywhere in a line (Notion's and Obsidian's Link to page). */
const PAGE_LINK = /\[\[((?:[^\s[\]/@]| (?! ))*)$/;

/**
 * `/word` or `@words` right before the caret, at the start of a line or after a space; or `[[words`
 * anywhere (a mention menu with no dates). Exported for tests.
 */
export function slashState(view: EditorView, dismissedAt: number | null): SlashState | null {
	const sel = view.state.selection;
	if (!(sel instanceof TextSelection) || !sel.empty || !view.hasFocus()) return null;
	const { $from } = sel;
	if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;
	const before = $from.parent.textBetween(0, $from.parentOffset, undefined, ' '); // a line break counts as a space
	const link = PAGE_LINK.exec(before);
	if (link && link[1].length <= 30 && !link[1].startsWith(' ')) {
		const from = $from.pos - link[1].length - 2;
		if (from !== dismissedAt) return { kind: 'mention', trigger: '[[', box: boxOf(view, from, $from.pos), query: link[1].toLowerCase(), from, to: $from.pos };
	}
	// A mention's query may hold single spaces (`@next week`); two spaces end it.
	// The last trigger on the line counts: a query holds no `/` or `@`, so an earlier dismissed `/`
	// (`a / b /`) can't swallow a later one.
	const m = /(?:^|\s)([/@])((?:[^\s/@]| (?! ))*)$/.exec(before);
	if (!m || m[2].length > (m[1] === '@' ? 30 : 20) || m[2].startsWith(' ') || (m[1] === '/' && !SLASH_QUERY.test(m[2]))) return null;
	// No `/` menu of blocks where blocks can't go (a table cell: `inputRules: 'inline'`).
	if (m[1] === '/' && $from.node(-1)?.type.spec.inputRules === 'inline') return null;
	const from = $from.pos - m[2].length - 1;
	if (from === dismissedAt) return null;
	return m[1] === '@' ? { kind: 'mention', trigger: '@', box: boxOf(view, from, $from.pos), query: m[2].toLowerCase(), from, to: $from.pos } : { kind: 'block', box: boxOf(view, from, $from.pos), query: m[2].toLowerCase(), from, to: $from.pos };
}

export const menuKey = new PluginKey('editor-menus');

/**
 * Reports the menus' state after every change. `onkey` gets first go at keys while the `/` menu
 * is open (arrows, Enter, Escape) and returns true if it used one.
 */
export function buildMenuPlugin(onchange: (s: MenuState) => void, onkey: (event: KeyboardEvent, slash: SlashState) => boolean): Plugin {
	let dismissed: number | null = null;
	let slash: SlashState | null = null;
	let gate: BarGate | null = null;
	let bar: BarState | null = null;
	const report = (view: EditorView) => {
		slash = slashState(view, dismissed);
		if (!slash && dismissed !== null && !slashState(view, null)) dismissed = null;
		const url = slash ? null : urlState(view);
		const at = slash || url ? null : barAt(view);
		// The bar waits for the selection to settle (bar-timing.ts); it's measured only once it shows,
		// and the bar last reported is kept while it would draw the same.
		const shown = gate ? gate.pass(at, view.state.selection) : at;
		const next = shown && barOf(view, shown);
		bar = sameBar(bar, next) ? bar : next;
		onchange({ bar, slash, url });
	};
	return new Plugin({
		key: menuKey,
		view(view) {
			gate = barGate(view, () => report(view));
			const later = () => setTimeout(() => !view.isDestroyed && report(view));
			// Focus can leave without a blur: when the editor's pane goes inert or hidden (a page that
			// closes), the browser drops focus silently. A menu left open then would sit over a page
			// that's gone while the keys go elsewhere, so any key or focus change outside the editor
			// re-checks, and an open menu closes once the editor no longer has focus.
			const stray = (event: Event) => {
				if (slash && !(event.target instanceof globalThis.Node && view.dom.contains(event.target))) report(view);
			};
			// A press anywhere but the editor and the menu itself closes the menu, as Esc does, even
			// where focus stays put (a toolbar or a margin that keeps the caret on mousedown).
			const outside = (event: PointerEvent) => {
				const target = event.target;
				if (!slash || !(target instanceof globalThis.Element) || view.dom.contains(target) || target.closest('[data-parasol-menu]')) return;
				dismissed = slash.from;
				report(view);
			};
			view.dom.addEventListener('focus', later);
			view.dom.addEventListener('blur', later);
			document.addEventListener('focusin', stray, true);
			document.addEventListener('keydown', stray, true);
			document.addEventListener('pointerdown', outside, true);
			return {
				update: report,
				destroy() {
					gate?.destroy();
					gate = null;
					view.dom.removeEventListener('focus', later);
					view.dom.removeEventListener('blur', later);
					document.removeEventListener('focusin', stray, true);
					document.removeEventListener('keydown', stray, true);
					document.removeEventListener('pointerdown', outside, true);
					if (slash) onchange({ bar: null, slash: null, url: null });
				},
			};
		},
		props: {
			handleKeyDown(view, event) {
				if (!slash) return false;
				if (event.key === 'Escape') {
					dismissed = slash.from;
					report(view);
					return true;
				}
				return onkey(event, slash);
			},
		},
	});
}

// ── Running what the menus pick ─────────────────────────────────────────────────────────────

/**
 * The `/` menu's rows for a query: every extension's and the host's (`setHostSlashItems`), the
 * best matches first (slash-rank.ts). With the `/query`'s range, only the rows that fit the
 * caret's line.
 */
export const slashMatches = (state: EditorState, query: string, range: { from: number; to: number } | null = null): SlashItem[] =>
	rankSlash(slashItemsOf(state).filter((i) => fitsLine(state, i, range)), query);

/**
 * Removes the `@query` (or `[[query`, with a `]]` typed after it) text and puts the mention in its
 * place, in the marks the `@` had. One undo step from the typed `@` to the mention, named
 * "Mention".
 */
export function runMention(view: EditorView, slash: SlashState, hit: Pick<MentionHit, 'id' | 'label' | 'href'>) {
	// A source that `links` puts a link to the thing where it has an address, else a chip.
	const asLink = !!hit.href && !!servicesOf(view.state).mentions.links;
	const close = slash.trigger === '[[' && view.state.doc.textBetween(slash.to, Math.min(slash.to + 2, view.state.doc.resolve(slash.to).end())) === ']]' ? 2 : 0;
	inStep(asLink ? 'Link' : 'Mention', () => {
		view.dispatch(joinStep(view.state.tr.delete(slash.from, slash.to + close)));
		const put = (tr: Transaction) => view.dispatch(joinStep(tr));
		if (!(asLink && insertMentionLink({ label: hit.label, href: hit.href! })(view.state, put))) insertMention(hit)(view.state, put);
	});
	view.focus();
}

/**
 * Removes the `/query` text and runs the item. Returns the file kind to pick, if the item wants a file.
 * One undo step from the typed `/` to the item's change: both join the `/query`'s
 * step, which is then named for what the pick did ("Turn into Heading 2"), else "Insert Divider".
 */
export function runSlash(view: EditorView, slash: SlashState, item: SlashItem): 'image' | 'video' | null {
	const run = item.run;
	// A file to pick: the `/query` goes with the typing, and the file lands as a step of its own.
	if (run === 'pick-image' || run === 'pick-video') {
		view.dispatch(joinStep(view.state.tr.delete(slash.from, slash.to)));
		view.focus();
		return run === 'pick-image' ? 'image' : 'video';
	}
	inStep(`Insert ${item.label}`, () => {
		view.dispatch(joinStep(view.state.tr.delete(slash.from, slash.to)));
		view.focus();
		run(view.state, (tr) => view.dispatch(joinStep(tr)), view);
	});
	return null;
}
