/**
 * Windowing for a long list of same-height rows (desktop/ListPane.svelte; `@parasolui/ui/list`), kept apart so it
 * can be tested without a DOM. Two rules:
 *
 * - `windowOf`: which rows to render for a scroll position, with some rows of overscan each side so
 *   a fast scroll or an arrow key never shows a gap.
 * - `revealOffset`: where to scroll so a row the keyboard moved to is in view, kept the lead
 *   (`revealSpan`) from the edge it's moving toward (design rule 20, the same rule as
 *   list-fade.ts's `revealRow`, done from the row index because a windowed row past the edge
 *   isn't in the DOM yet).
 *
 * - `windowOfTops` / `revealSpan`: the same for rows of different heights (a grouped list's
 *   headers, a grid's rows of tiles; CommandPalette), from each row's top.
 *
 * Lengths are layout px (desktop windows only, never the popup's scaled card).
 */

/** Lists shorter than this render every row: windowing isn't worth it. */
export const WINDOW_FROM = 120

export type Window = { start: number; end: number }

/** The rows [start, end) to render. */
export function windowOf(scrollTop: number, viewport: number, rowHeight: number, count: number, overscan = 8): Window {
	if (count <= WINDOW_FROM) return { start: 0, end: count }
	// Not measured yet (the first draw): a first screenful, never the whole list.
	if (rowHeight <= 0) return { start: 0, end: WINDOW_FROM }
	const first = Math.floor(Math.max(0, scrollTop) / rowHeight)
	const shown = Math.ceil(Math.max(viewport, rowHeight) / rowHeight) + 1
	return { start: Math.max(0, first - overscan), end: Math.min(count, first + shown + overscan) }
}

/**
 * The scrollTop that shows row `index` the lead (`revealSpan`) from the edge it's moving toward,
 * or null when it already shows so. The first row scrolls to the very top, the last to the very
 * end. `edge` is the scroller's padding before the first row and after the last.
 */
export function revealOffset(
	index: number,
	{
		scrollTop,
		viewport,
		rowHeight,
		count,
		fade = 32,
		edge = 0,
	}: { scrollTop: number; viewport: number; rowHeight: number; count: number; fade?: number; edge?: number },
): number | null {
	if (index < 0 || index >= count || viewport <= 0) return null
	const max = Math.max(0, count * rowHeight + 2 * edge - viewport)
	if (index === 0) return scrollTop === 0 ? null : 0
	if (index === count - 1) return scrollTop >= max ? null : max
	const top = edge + index * rowHeight
	return revealSpan({ top, bottom: top + rowHeight, scrollTop, viewport, fade, max })
}

/** How many rows a PageUp / PageDown moves: one viewport, less one row of overlap. */
export const pageRows = (viewport: number, rowHeight: number) => Math.max(1, Math.floor(viewport / Math.max(1, rowHeight)) - 1)

/** The last row whose top is at or above `y` (rows 0..count-1, `tops` sorted, `tops[count]` the end). */
function rowAt(tops: readonly number[], y: number): number {
	let lo = 0
	let hi = tops.length - 2
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1
		if (tops[mid] <= y) lo = mid
		else hi = mid - 1
	}
	return Math.max(0, lo)
}

/**
 * `windowOf` for rows of different heights: `tops[i]` is row i's top and `tops[count]` where the
 * last one ends, so `tops` has one more entry than there are rows.
 */
export function windowOfTops(scrollTop: number, viewport: number, tops: readonly number[], overscan = 8): Window {
	const count = Math.max(0, tops.length - 1)
	if (count <= WINDOW_FROM) return { start: 0, end: count }
	const first = rowAt(tops, Math.max(0, scrollTop))
	const last = rowAt(tops, Math.max(0, scrollTop) + Math.max(1, viewport))
	return { start: Math.max(0, first - overscan), end: Math.min(count, last + 1 + overscan) }
}

/**
 * Where to scroll so a row spanning [top, bottom) shows its lead from the edge it's moving toward,
 * or null when it already does. The lead is the fade's height plus the row's own: the next row
 * shows past it whether a heading comes between or not, and each key press moves the row the
 * same distance on screen once the list scrolls. Near the ends the list stops at 0 or `max` and
 * the row goes on toward the edge. The first and last rows (to the very start and end) are the
 * caller's. list-fade.ts's `revealRow` uses it for a drawn list.
 */
export function revealSpan({
	top,
	bottom,
	scrollTop,
	viewport,
	fade = 32,
	max = Infinity,
}: {
	top: number
	bottom: number
	scrollTop: number
	viewport: number
	fade?: number
	max?: number
}): number | null {
	if (viewport <= 0) return null
	const size = bottom - top
	// Never more than fits on both sides at once, so a short list still settles.
	const lead = Math.min(Math.min(fade, viewport / 4) + size, Math.max(0, (viewport - size) / 2))
	let to: number
	if (bottom + lead > scrollTop + viewport) to = bottom + lead - viewport
	else if (top - lead < scrollTop) to = top - lead
	else return null
	to = Math.max(0, Math.min(max, Math.round(to)))
	return to === scrollTop ? null : to
}

/**
 * Where a list of rows (`tops` as in `windowOfTops`) opens so its chosen row shows: at 0 when
 * the row is already in view clear of the bottom fade, else with one row above it for context and
 * that row's top on the list's top edge, so the list never opens on a row cut in half. Near the end
 * it stops at the last row top that still fills the view.
 */
export function openOffset({
	tops,
	row,
	viewport,
	height,
	fade = 32,
}: {
	tops: readonly number[]
	row: number
	viewport: number
	height: number
	fade?: number
}): number {
	if (row <= 0 || viewport <= 0 || row >= tops.length - 1) return 0
	if (tops[row + 1] + fade <= viewport) return 0
	const max = Math.max(0, height - viewport)
	let at = row - 1
	while (at > 0 && tops[at] > max) at--
	return tops[at]
}
