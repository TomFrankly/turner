/**
 * When a clip or a video page's player is near the screen, shared by every block on the page: one
 * IntersectionObserver per distance rather than one per block. `watchNear(el, margin, fn)` calls
 * `fn(near)` each time the element comes within `margin` of the scroller's view or leaves it, and
 * returns the function that stops watching.
 *
 * Without IntersectionObserver (Node, test DOMs) nothing is ever reported: the blocks stay as
 * they were drawn, which is their poster or card.
 */

type Watch = (near: boolean) => void;
const observers = new Map<string, { io: IntersectionObserver; fns: Map<Element, Watch> }>();

export function watchNear(el: Element, margin: string, fn: Watch): () => void {
	if (typeof IntersectionObserver === 'undefined') return () => {};
	const o = observerFor(margin);
	o.fns.set(el, fn);
	o.io.observe(el);
	return () => {
		o.io.unobserve(el);
		o.fns.delete(el);
	};
}

// Made in a function of its own: a callback made inside watchNear would share its closure's scope,
// and so hold the first block it watched (and that block's whole page) for as long as the page runs.
function observerFor(margin: string) {
	let o = observers.get(margin);
	if (o) return o;
	const fns = new Map<Element, Watch>();
	const io = new IntersectionObserver(
		(entries) => {
			for (const e of entries) fns.get(e.target)?.(e.isIntersecting);
		},
		// `scrollMargin` widens the page's own scroller too (the editor scrolls inside one), where the
		// browser has it; elsewhere near means on screen.
		{ rootMargin: margin, scrollMargin: margin } as IntersectionObserverInit,
	);
	o = { io, fns };
	observers.set(margin, o);
	return o;
}

/** Near: within a screen above or below, so the player is ready by the time it scrolls in. */
export const NEAR = '100% 0px';
/** Far: more than two screens away, where a playing clip is paused and a player can be let go. */
export const FAR = '200% 0px';

/** Runs `fn` once the browser is idle (or after a frame where it can't say). Returns a cancel. */
export function whenIdle(fn: () => void): () => void {
	if (typeof requestIdleCallback === 'function') {
		const id = requestIdleCallback(fn, { timeout: 2000 });
		return () => cancelIdleCallback(id);
	}
	const id = setTimeout(fn, 200);
	return () => clearTimeout(id);
}

/** The play button's triangle, drawn the same on a clip's poster and an embed's card. */
export function playIcon(): HTMLElement {
	const span = document.createElement('span');
	span.className = 'ref-play';
	span.setAttribute('aria-hidden', 'true');
	span.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M8 5.5v13a.5.5 0 0 0 .77.42l10.2-6.5a.5.5 0 0 0 0-.84L8.77 5.08A.5.5 0 0 0 8 5.5z" fill="currentColor"/></svg>';
	return span;
}
