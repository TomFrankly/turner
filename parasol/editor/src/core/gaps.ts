/**
 * The gap above a block that depends on the element drawn before it (editor-doc.css: list rows in
 * a run sit closer, the text under a heading sits closer, notes start under a rule): the element
 * before it says what it is with a class on this one, `pm-after-row` and the like, so the
 * stylesheet keys those gaps on the block itself and never on a `+` combinator.
 *
 * Chrome restyles every block a `+` rule could match whenever a block is put in or taken out
 * next to one its left side matches (every block, when the rule's right side has no class): one
 * Enter in a list row would restyle every row on the page. A class changes on one block, and
 * only that block is restyled.
 *
 * The classes follow the drawn elements, as `+` did: a widget between two blocks (the gap
 * cursor, an upload's placeholder, a hidden section's "nothing here" line) is the element before
 * the second, and takes its own gap from the first. So they are drawn on the DOM, not as
 * decorations: the editor keeps no set the size of the page to map on every key press, and only
 * the elements the view just put in, took out or restyled (and the one after each) are looked at.
 */
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { onDrawn } from './page-update';

type Kind = {
	/** The class the element after gets. */
	after: string;
	/** True when an element is this kind (the element before). */
	is: (el: Element) => boolean;
	/** True when the stylesheet has a gap for an element after this kind (the class goes only there). */
	on: (el: Element) => boolean;
};

const has = (el: Element, c: string) => el.classList.contains(c);
const row = (el: Element) => has(el, 'flat-list-item');
const bigHeading = (el: Element) => el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3';

/**
 * The kinds of element whose next one has a gap of its own; the stylesheet's gap rules name each
 * `after` class. Each keys on what its extension draws (`pm-nested` is the nest extension's), so an
 * editor without that extension never gets its class.
 */
export const GAP_KINDS: readonly Kind[] = [
	{ after: 'pm-after-row', is: row, on: (el) => row(el) || has(el, 'pm-nested') },
	{ after: 'pm-after-nested', is: (el) => has(el, 'pm-nested'), on: row },
	{ after: 'pm-after-page', is: (el) => has(el, 'pm-page'), on: (el) => has(el, 'pm-page') },
	{ after: 'pm-after-heading', is: bigHeading, on: (el) => !bigHeading(el) },
	{ after: 'pm-after-footnote', is: (el) => has(el, 'pm-footnote'), on: (el) => has(el, 'pm-footnote') },
];

/** The elements whose children have gap rules in the stylesheet, besides the page (`.pm-doc`). */
export const GAP_PARENTS = ['pm-toggle-content', 'pm-callout-body'] as const;

/** True for an element whose children the gap rules read: the page, a toggle's or callout's blocks, or a page drawn apart before it's put in one. */
const gapBox = (node: Node | null): boolean =>
	(typeof DocumentFragment !== 'undefined' && node instanceof DocumentFragment) || (node instanceof Element && (has(node, 'pm-doc') || GAP_PARENTS.some((name) => has(node, name))));

/** How much work the gaps did, for tests: passes over the view's changes, and elements looked at. */
export const gapWork = { passes: 0, looked: 0 };

/**
 * Gives `el` exactly the gap classes the element drawn before it calls for, and takes off the rest
 * (all of them outside a box the gap rules read, as in the editor). True when a class was wrong;
 * `write: false` only says so.
 */
export function drawGap(el: Element, write = true): boolean {
	gapWork.looked++;
	const before = gapBox(el.parentNode) ? el.previousElementSibling : null;
	let changed = false;
	for (const k of GAP_KINDS) {
		const want = !!before && k.is(before) && k.on(el);
		if (want === has(el, k.after)) continue;
		if (write) el.classList.toggle(k.after, want);
		changed = true;
	}
	return changed;
}

/** Gives every element in `root`'s boxes (a toggle's, a callout's) its gap classes. */
function drawInside(root: Element): boolean {
	let changed = false;
	for (const name of GAP_PARENTS) for (const box of root.getElementsByClassName(name)) for (const el of box.children) changed = drawGap(el) || changed;
	return changed;
}

/**
 * Gives a page's blocks drawn without the editor (an app's own `.pm-doc` markup, saved HTML) the
 * gap classes the editor would: without them, the text under a heading and a run of list rows take
 * the plain gap between blocks. `root` is the `.pm-doc` box (or a fragment of its blocks). Draw
 * again after changing its blocks.
 */
export function drawGaps(root: Element | DocumentFragment): void {
	for (const el of root.children) drawGap(el);
	for (const name of GAP_PARENTS) for (const box of root.querySelectorAll(`.${name}`)) for (const el of box.children) drawGap(el);
}

/** The view's DOM observer is internal to ProseMirror; unpaused, it reads a class change on a block as an edit and draws the block again. */
type Observer = { stop(): void; start(): void };

/** Where the plugin finds the view's DOM observer; a test swaps it to act out a ProseMirror that renamed it. */
export const viewObserver = {
	of: (view: EditorView): Partial<Observer> | undefined => (view as unknown as { domObserver?: Partial<Observer> }).domObserver,
};

/** Passes in a row that no edit asked for, each changing classes, before the page gets a turn: past this it's a write fight. Edits never count, however many. */
export const GAP_LOOP = 1000;

/** How long drawing waits after a write fight before it tries again, doubled each time it trips, up to the last. */
const BACKOFF = [50, 100, 200, 400, 800, 1600, 3200, 6400];

class Gaps {
	private watch: MutationObserver | null = null;
	private observer: Observer | null = null;
	/** Changing passes in a row that no edit asked for (a dispatched change never counts). */
	private burst = 0;
	private trips = 0;
	private paused: ReturnType<typeof setTimeout> | null = null;
	/** The state last drawn. */
	private state: EditorState;
	/** Blocks that were there before a change, whose gap waits until the page is laid out with it (`redraw`). */
	private later: Element[] = [];

	constructor(private view: EditorView) {
		this.state = view.state;
		const observer = viewObserver.of(view);
		if (typeof observer?.stop !== 'function' || typeof observer.start !== 'function') {
			// Never write without the pause: ProseMirror would read each class change as an edit and redraw, forever. The page keeps plain gaps instead.
			console.error('block gaps: the view has no domObserver.stop/start to pause around class writes (renamed in a prosemirror-view upgrade?), so list, heading and page gaps are off.');
			return;
		}
		this.observer = observer as Observer;
		this.watch = new MutationObserver((records) => this.redraw(records, true));
		this.drawAll();
		this.watch.observe(view.dom, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
		onDrawn.set(view, () => this.draw(true));
	}

	private drawAll(): boolean {
		let changed = false;
		this.quietly(() => {
			for (const el of this.view.dom.children) changed = drawGap(el) || changed;
			changed = drawInside(this.view.dom) || changed;
		});
		this.watch?.takeRecords();
		return changed;
	}

	/**
	 * Draws the gaps the view's last changes reach: each element put in or restyled, and the one after
	 * it and after each taken out. Before the selection is put there (`quiet`), only those put in get
	 * theirs, and those restyled where no block came or went; the rest are left for later. When blocks
	 * above the window come or go, the browser scrolls so the first block in it stays where it was, but not
	 * when that block's own margin changes in the same layout.
	 */
	private redraw(records: MutationRecord[], unprompted: boolean, quiet = false): void {
		const touched = new Set<Element>(this.later);
		this.later = [];
		if (this.paused) return;
		const put = new Set<Element>();
		const restyled = new Set<Element>();
		let moved = false;
		const within: Element[] = [];
		const add = (node: Node | null) => {
			while (node && !(node instanceof Element)) node = node.nextSibling;
			if (node instanceof Element) touched.add(node);
		};
		for (const r of records) {
			if (r.type === 'attributes') {
				const el = r.target as Element;
				if (!gapBox(el.parentNode)) continue;
				touched.add(el);
				restyled.add(el);
				add(el.nextSibling);
			} else if (gapBox(r.target)) {
				moved = true;
				for (const node of r.addedNodes) {
					if (!(node instanceof Element)) continue;
					touched.add(node);
					put.add(node);
					add(node.nextSibling);
					// A toggle or callout drawn again: the blocks in it are new too.
					if (node.firstElementChild) within.push(node);
				}
				if (r.removedNodes.length) add(r.nextSibling);
			}
		}
		if (!touched.size) return;
		gapWork.passes++;
		// Still in the page, which may itself be out of the document for now (not `isConnected`).
		const here = (el: Element) => this.view.dom.contains(el);
		let changed = false;
		const draw = () => {
			for (const el of touched) {
				if (!here(el)) continue;
				const wait = quiet && !put.has(el) && (moved || !restyled.has(el));
				const wrong = drawGap(el, !wait);
				if (wrong && wait) this.later.push(el);
				else changed = wrong || changed;
			}
			for (const el of within) if (here(el)) changed = drawInside(el) || changed;
		};
		if (quiet) draw();
		else this.quietly(draw);
		// The class changes just made: never read back.
		this.watch?.takeRecords();
		if (changed && unprompted) this.guard();
	}

	/**
	 * A pass no edit asked for that changed classes means something else changed them (a script, an
	 * extension). Back to back, past GAP_LOOP, before the page gets a turn, it's undoing
	 * them as they're made: drawing pauses, says so once, and tries again later, drawing the page whole.
	 */
	private guard(): void {
		if (this.burst++ === 0) setTimeout(() => (this.burst = 0));
		if (this.burst <= GAP_LOOP) return;
		if (this.trips === 0) console.error(`block gaps: paused after ${GAP_LOOP} passes in a row that changed classes; something on the page keeps changing them back. Trying again shortly.`);
		const wait = BACKOFF[Math.min(this.trips++, BACKOFF.length - 1)];
		this.paused = setTimeout(() => {
			this.paused = null;
			this.burst = 0;
			if (this.drawAll()) this.guard();
		}, wait);
	}

	private quietly(draw: () => void): void {
		this.observer!.stop();
		try {
			draw();
		} finally {
			this.observer!.start();
		}
	}

	/**
	 * Runs when the view has drawn a change: before it puts the selection there (`onDrawn`, with its
	 * observer stopped: `quiet`), and before it scrolls, for what it drew since (a selected block's
	 * class) and what was left for later. So the gaps are in place when it measures. A new state is an
	 * edit; the same state is the view redrawing what something else changed in its DOM (a class taken
	 * off a block), which is how a fight with that something goes.
	 */
	private draw(quiet = false): void {
		const records = this.watch?.takeRecords();
		// Laid out already when the selection was put there, which reads it: then this costs nothing.
		if (this.later.length && this.view.hasFocus()) void this.view.dom.offsetHeight;
		if (records && (records.length || this.later.length)) this.redraw(records, this.view.state === this.state, quiet);
	}

	update(view: EditorView): void {
		this.draw();
		this.state = view.state;
	}

	destroy(): void {
		onDrawn.delete(this.view);
		this.watch?.disconnect();
		if (this.paused) clearTimeout(this.paused);
	}
}

export const blockGapsKey = new PluginKey('block-gaps');

/** Keeps the gap classes on the page's blocks and the widgets between them. */
export const blockGapsPlugin = () => new Plugin({ key: blockGapsKey, view: (view) => new Gaps(view) });
