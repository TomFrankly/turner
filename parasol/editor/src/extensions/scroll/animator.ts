/**
 * One scroll animation per scroller, which retargets: a scroll asked for while one is
 * running moves the destination on from where that one was heading and carries on from where the
 * scroller is now, so holding an arrow key extends the scroll instead of restarting it and the
 * page never falls behind the caret. Ease-out cubic. Reduced motion, or a duration of 0, jumps.
 * A wheel or touch on the scroller stops the run, and a scroll from elsewhere is never pulled
 * back, so the animation never fights the reader or the browser.
 *
 * The target is clamped to the scroll range, `ahead` says how much is still to come (so a new step is
 * measured from where the page is going, not where it is), and `nudge` shifts a run for an
 * outside scroll (a drag's edge scroll).
 */

interface Run {
	/** Where this run last put the scroller, to notice a scroll from elsewhere. */
	at: number;
	from: number;
	to: number;
	start: number;
	ms: number;
	frame: number;
	stop: () => void;
}

const runs = new WeakMap<Element, Run>();

/** True when the reader asked for reduced motion. */
export function reducedMotion(): boolean {
	return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const maxTop = (el: Element) => (typeof el.scrollHeight === 'number' ? Math.max(0, el.scrollHeight - el.clientHeight) : Infinity);

/** Sets the scroll at once, past any CSS `scroll-behavior: smooth`. */
function setTop(el: Element, top: number) {
	if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: 'instant' });
	else el.scrollTop = top;
}

/**
 * Scrolls `el` by `by` pixels from where it's heading, over `ms` (0 or reduced motion: at once).
 * Returns the animation's duration (0 when it jumped or had nowhere to go).
 */
export function animateBy(el: Element, by: number, ms: number): number {
	const run = current(el);
	const max = maxTop(el);
	const to = Math.min(Math.max((run ? run.to : el.scrollTop) + by, 0), max);
	if (ms <= 0 || reducedMotion()) {
		stopScroll(el);
		setTop(el, to);
		return 0;
	}
	if (Math.abs(to - el.scrollTop) < 1) return 0;
	const now = performance.now();
	if (run) {
		Object.assign(run, { at: el.scrollTop, from: el.scrollTop, to, start: now, ms });
		return ms;
	}
	const target: EventTarget = el === document.scrollingElement ? window : el;
	const stop = () => stopScroll(el);
	target.addEventListener('wheel', stop, { passive: true });
	target.addEventListener('touchstart', stop, { passive: true });
	const next: Run = {
		at: el.scrollTop,
		from: el.scrollTop,
		to,
		start: now,
		ms,
		frame: 0,
		stop: () => {
			target.removeEventListener('wheel', stop);
			target.removeEventListener('touchstart', stop);
		},
	};
	runs.set(el, next);
	const tick = (time: number) => {
		if (outside(el, next, time)) return stopScroll(el);
		const t = Math.min(Math.max((time - next.start) / next.ms, 0), 1);
		setTop(el, next.from + (next.to - next.from) * (1 - Math.pow(1 - t, 3)));
		next.at = el.scrollTop;
		if (t < 1) next.frame = requestAnimationFrame(tick);
		else stopScroll(el);
	};
	next.frame = requestAnimationFrame(tick);
	return ms;
}

/**
 * Something else scrolled since the last frame (the browser keeping a fast caret in view, a
 * scrollbar drag): never pull the page back. Moved the run's way and short of its target, the run
 * carries on from there; past it, or the other way, it stops. True when it should stop.
 */
function outside(el: Element, run: Run, time: number): boolean {
	const moved = el.scrollTop - run.at;
	if (Math.abs(moved) <= 1) return false;
	const way = Math.sign(run.to - run.at);
	if (Math.sign(moved) !== way || way * (run.to - el.scrollTop) <= 1) return true;
	Object.assign(run, { at: el.scrollTop, from: el.scrollTop, start: time });
	return false;
}

/** The running animation, unless a scroll from elsewhere has overtaken it since its last frame. */
function current(el: Element): Run | undefined {
	const run = runs.get(el);
	if (run && outside(el, run, performance.now())) stopScroll(el);
	return runs.get(el);
}

/** How far the running animation still has to go (0 when none runs). */
export function ahead(el: Element): number {
	const run = current(el);
	return run ? run.to - el.scrollTop : 0;
}

/** True while `el` is animating. */
export const scrolling = (el: Element): boolean => runs.has(el);

/** Stops the running animation where it is. */
export function stopScroll(el: Element): void {
	const run = runs.get(el);
	if (!run) return;
	cancelAnimationFrame(run.frame);
	run.stop();
	runs.delete(el);
}

/**
 * Moves a running animation on by `by` pixels at once, towards its target (never past it), and
 * carries on from there: for when the page has fallen behind keys that come faster than frames.
 */
export function catchUp(el: Element, by: number): void {
	const run = current(el);
	if (!run || Math.sign(by) !== Math.sign(run.to - el.scrollTop)) return;
	const top = Math.abs(by) >= Math.abs(run.to - el.scrollTop) ? run.to : el.scrollTop + by;
	setTop(el, top);
	Object.assign(run, { at: el.scrollTop, from: el.scrollTop, start: performance.now() });
}

/**
 * Scrolls `el` by `by` pixels at once, moving a running animation along with it: the hook for an
 * outside scroll each frame (a drag near the edge) that shouldn't fight a caret scroll.
 */
export function nudge(el: Element, by: number): void {
	const before = el.scrollTop;
	setTop(el, Math.min(Math.max(before + by, 0), maxTop(el)));
	const moved = el.scrollTop - before;
	const run = runs.get(el);
	if (run) {
		run.at += moved;
		run.from += moved;
		run.to += moved;
	}
}
