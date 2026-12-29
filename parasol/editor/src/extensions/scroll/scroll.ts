/**
 * Scrolling the page to the caret, a position or an element, the one scroller every
 * part of the editor uses: ProseMirror's own scroll-into-view (a block step), undo and redo (a
 * reveal), jumps (centring), and later block selection and drags. Measures in the nearest
 * scrolling ancestor, or the window when nothing around the editor scrolls, from where a running
 * animation is heading.
 */
import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { ahead, animateBy, catchUp } from './animator';
import { STEP_MARGIN, STEP_MS, centreDelta, centreDuration, revealDelta, shifted, stepDelta, type Span } from './geometry';

/**
 * - `step` (the default): keep the caret's whole block in view with `margin` to spare, animated.
 * - `reveal`: only when it's off screen, landing 30% in from the edge it came past; jumps (undo).
 * - `centre`: put it in the middle, animated for 120ms + 7√px (at most 350ms), even when it's in view.
 */
export type ScrollMode = 'step' | 'reveal' | 'centre';

export interface ScrollOptions {
	mode?: ScrollMode;
	/** false jumps; true animates a reveal too. Reduced motion always jumps. */
	animate?: boolean;
	/** A step's room to spare, in pixels (48). */
	margin?: number;
}

/** The nearest ancestor that scrolls vertically, or the document's scroller (the window). */
export function scrollerOf(el: Element | null): Element {
	for (let node = el; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
		const { overflowY } = getComputedStyle(node);
		if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
	}
	return document.scrollingElement ?? document.documentElement;
}

/**
 * The pane an element is in, for something placed at its top or side: what scrolls it (`scrollerOf`)
 * or, when nothing overflows yet, the nearest box that would. A box that only scrolls sideways has
 * the same style and is as tall as its content, so one taller than what it's in isn't the pane.
 */
export function paneOf(el: Element | null): Element {
	const page = document.scrollingElement ?? document.documentElement;
	const scroller = scrollerOf(el);
	if (scroller !== page) return scroller;
	for (let node = el; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
		const { overflowY } = getComputedStyle(node);
		if ((overflowY === 'auto' || overflowY === 'scroll') && node.clientHeight <= window.innerHeight) return node;
	}
	return page;
}

/** Where the part of an editor that shows ends, in viewport pixels, while something covers its bottom. */
const covers = new WeakMap<Element, () => number>();

/**
 * Says that something covers the bottom of the page `dom` (an editor's element) is in: an on-screen
 * keyboard, the tools and menu on it. `edge` gives its top in viewport pixels, read at each scroll;
 * null takes it away.
 */
export function setCover(dom: Element, edge: (() => number) | null) {
	if (edge) covers.set(dom, edge);
	else covers.delete(dom);
}

/** The top of what covers the page around `from`, or Infinity. */
function coverOf(from: Element): number {
	for (let node: Element | null = from; node; node = node.parentElement) {
		const edge = covers.get(node);
		if (edge) return edge();
	}
	return Infinity;
}

/** The part of the scroller that shows, in viewport pixels. */
function areaOf(scroller: Element, from: Element): Span {
	const area = boxOf(scroller);
	return { top: area.top, bottom: Math.min(area.bottom, coverOf(from)) };
}

function boxOf(scroller: Element): Span {
	if (scroller === document.scrollingElement || scroller === document.documentElement) return { top: 0, bottom: window.innerHeight };
	const top = scroller.getBoundingClientRect().top + scroller.clientTop;
	return { top, bottom: top + scroller.clientHeight };
}

/** How far inside the view a step keeps the caret's line while its animation catches up. */
const KEEP_IN = 24;

/**
 * Scrolls the nearest scrolling ancestor of `from` so `target` shows, `block` being what a step
 * brings into view with it. Returns the animation's duration in ms (0 when it jumped or didn't move).
 */
export function scrollToSpan(from: Element, target: Span, block: Span | null, options: ScrollOptions = {}): number {
	const mode = options.mode ?? 'step';
	const scroller = scrollerOf(from.parentElement);
	const view = areaOf(scroller, from);
	if (view.bottom - view.top <= 0) return 0;
	// A step that has fallen behind (keys faster than frames) jumps on to keep the caret a line
	// inside the view: past the edge, the browser would jump it to the middle on the next key.
	const lag = ahead(scroller);
	if (mode === 'step' && lag) {
		const behind = lag > 0 ? target.bottom - (view.bottom - KEEP_IN) : view.top + KEEP_IN - target.top;
		if (behind > 0) {
			const before = scroller.scrollTop;
			catchUp(scroller, Math.sign(lag) * behind);
			target = shifted(target, before - scroller.scrollTop);
			if (block) block = shifted(block, before - scroller.scrollTop);
		}
	}
	// Measure where things will be once the running animation lands.
	const pending = ahead(scroller);
	const caret = shifted(target, -pending);
	const around = block && shifted(block, -pending);
	const by =
		mode === 'reveal' ? revealDelta(caret, view) : mode === 'centre' ? centreDelta(around ?? caret, view) : stepDelta(caret, around, view, options.margin ?? STEP_MARGIN);
	if (!by) return 0;
	const ms = options.animate === false || (mode === 'reveal' && !options.animate) ? 0 : mode === 'centre' ? centreDuration(by) : STEP_MS;
	return animateBy(scroller, by, ms);
}

/** An element's span, for `scrollToElement` and the block around a position. */
const spanOf = (el: Element): Span => {
	const { top, bottom } = el.getBoundingClientRect();
	return { top, bottom };
};

/** The DOM of the textblock (or the selected node) that holds `pos`, the unit a step reveals. */
function blockDOM(view: EditorView, pos: number, node: boolean): Element | null {
	if (node) {
		const dom = view.nodeDOM(pos);
		return dom instanceof Element ? dom : null;
	}
	const $pos = view.state.doc.resolve(pos);
	for (let d = $pos.depth; d > 0; d--) {
		if (!$pos.node(d).isTextblock) continue;
		const dom = view.nodeDOM($pos.before(d));
		return dom instanceof Element ? dom : null;
	}
	return null;
}

/**
 * Scrolls to a position in the editor (a footnote, a block link's target). With `centre`, its line
 * (or the selected picture) is centred. Returns the animation's duration, -1 when it can't be measured.
 */
export function scrollToPos(view: EditorView, pos: number, options: ScrollOptions = {}): number {
	const node = view.state.selection instanceof NodeSelection && view.state.selection.from === pos;
	let caret: Span;
	let around: Span | null;
	try {
		const block = blockDOM(view, pos, node);
		caret = node && block ? spanOf(block) : view.coordsAtPos(pos);
		around = block ? spanOf(block) : null;
	} catch {
		return -1;
	}
	// Centring a position centres its line, not a whole (perhaps long) block.
	return scrollToSpan(view.dom, caret, options.mode === 'centre' ? caret : around, options);
}

/**
 * Scrolls to the selection's head the given way (a block step unless told otherwise). Returns the
 * animation's duration in ms, so a flash can be timed to land with it; -1 when it can't be measured.
 */
export function scrollToCaret(view: EditorView, options: ScrollOptions = {}): number {
	const { selection } = view.state;
	return scrollToPos(view, selection instanceof NodeSelection ? selection.from : selection.head, options);
}

/** Scrolls an element into view the given way (selected blocks, a found match's mark). */
export function scrollToElement(el: Element, options: ScrollOptions = {}): number {
	const span = spanOf(el);
	return scrollToSpan(el, span, span, options);
}
