/**
 * How far to scroll, as pure arithmetic on vertical spans in viewport pixels. Three
 * ways: a block step (the caret's whole block comes into view with a margin to spare, instead of
 * creeping a line at a time), a reveal (only when off screen, landing 30% in: undo), and centring
 * (jumps: find, footnotes, block links), whose duration grows with the distance.
 *
 * A step brings the caret's block fully into view (and never scrolls
 * the caret out past the other edge) rather than always moving a whole extra block; a block taller
 * than the view falls back to the caret with its margin.
 */

/** Room left between the revealed block and the edge of the view. */
export const STEP_MARGIN = 48;
/** A step's animation, short so keystrokes stay snappy. */
export const STEP_MS = 150;
/** How far in from the edge a reveal lands the caret, as a share of the visible height. */
export const REVEAL_INSET = 0.3;
export const CENTRE_MIN_MS = 120;
export const CENTRE_MAX_MS = 350;

/** A vertical span in viewport pixels. */
export interface Span {
	top: number;
	bottom: number;
}

/**
 * The block step: 0 while the caret is at least `margin` in from both edges; otherwise enough to
 * bring the caret's whole block into view with `margin` to spare (just the caret when the block
 * is taller than the view). Positive scrolls down.
 */
export function stepDelta(caret: Span, block: Span | null, view: Span, margin = STEP_MARGIN): number {
	// A short view keeps at least half of itself for the caret.
	const m = Math.max(0, Math.min(margin, (view.bottom - view.top) / 4));
	const safeTop = view.top + m;
	const safeBottom = view.bottom - m;
	const fits = !!block && block.bottom - block.top <= safeBottom - safeTop;
	if (caret.bottom > safeBottom) {
		const least = caret.bottom - safeBottom;
		const most = Math.max(least, caret.top - safeTop);
		return clamp(fits ? block!.bottom - safeBottom : least, least, most);
	}
	if (caret.top < safeTop) {
		const least = safeTop - caret.top;
		const most = Math.max(least, safeBottom - caret.bottom);
		return -clamp(fits ? safeTop - block!.top : least, least, most);
	}
	return 0;
}

/** The undo reveal: 0 while the caret is in view; else the caret lands `inset` in from the edge it came past. */
export function revealDelta(caret: Span, view: Span, inset = REVEAL_INSET): number {
	const height = view.bottom - view.top;
	if (height <= 0 || (caret.top >= view.top && caret.bottom <= view.bottom)) return 0;
	const by = height * inset;
	return caret.top < view.top ? caret.top - view.top - by : caret.bottom - view.bottom + by;
}

/** Centring: the target's middle to the view's middle (0 when within a pixel). */
export function centreDelta(target: Span, view: Span): number {
	const by = (target.top + target.bottom) / 2 - (view.top + view.bottom) / 2;
	return Math.abs(by) < 1 ? 0 : by;
}

/** A centring scroll's duration: 120ms + 7√px, at most 350ms. Short hops snap, long jumps stay readable. */
export function centreDuration(px: number): number {
	return clamp(CENTRE_MIN_MS + Math.sqrt(Math.abs(px)) * 7, CENTRE_MIN_MS, CENTRE_MAX_MS);
}

/** A span moved by `by` pixels. */
export const shifted = (span: Span, by: number): Span => ({ top: span.top + by, bottom: span.bottom + by });

function clamp(n: number, lo: number, hi: number): number {
	return Math.min(Math.max(n, lo), hi);
}
