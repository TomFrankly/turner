/**
 * A picture's width: a percent of the page's width (one decimal), or null for the picture's own
 * size. A side handle resizes around the centre, so both edges move: the width changes by twice
 * the pointer's move. Pure, so the schema reads widths in Node.
 */

/** The narrowest a picture can be made, in pixels. */
export const MIN_WIDTH_PX = 96;

export type CenterResize = {
	/** The picture's width when the press started, and the page's, in pixels. */
	startWidth: number;
	container: number;
	startX: number;
	x: number;
	side: 'left' | 'right';
	min?: number;
};

/** The width a centred resize gives, as a percent of the page (one decimal, 100 at most). */
export function centerResize({ startWidth, container, startX, x, side, min = MIN_WIDTH_PX }: CenterResize): number {
	const moved = side === 'right' ? x - startX : startX - x;
	const px = Math.max(Math.min(min, container), Math.min(container, startWidth + 2 * moved));
	return Math.round((px / container) * 1000) / 10;
}

/** A stored width as a number in 1–100, or null (the picture's own size). */
export function readWidth(value: unknown): number | null {
	const n = typeof value === 'string' ? parseFloat(value) : value;
	return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(100, Math.round(n * 10) / 10) : null;
}
