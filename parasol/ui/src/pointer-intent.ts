// Pointer intent: a list or menu takes its active row from the pointer only after the pointer
// really moves (design rule 21).
//
// A list that opens, filters, re-renders or scrolls under a still pointer gets pointer events
// the user never made: Chrome fires mouseover/mouseenter (and, after a scroll or a layout
// change, a mousemove at the same spot) for whatever row is now under the cursor. A list that
// takes its active row from those events ends up with two highlighted rows: the keyboard's
// default and the one under the hidden cursor.
//
// `pointerIntent()` on the list (or menu content) element fixes that for everything inside it:
//
// - Moves that don't move are stopped at the list (capture phase), so per-row `onpointermove` /
//   `onmousemove` handlers, and kit (bits-ui) items that highlight on pointermove, only ever see
//   real moves. A move is real when the pointer's screen position changed since the last move
//   event in that window; screen coordinates don't change when content scrolls or a frame moves.
//   A move with no earlier position (the first the window has seen, or the first since the
//   pointer left it) only sets where the pointer is: it may be the move Chrome fires for a still
//   pointer that the list appeared under, whenever that comes. The next move that changes the
//   position is real, as Raycast and Spotlight wait for the pointer to move before it selects.
// - The list carries `data-pointer-idle` while the keyboard is in control: from when it mounts,
//   after any key (other than a lone modifier) and after it scrolls. Hover styles are written so
//   they don't apply inside `[data-pointer-idle]`, so a still pointer paints no :hover. A scroll
//   that takes control from the pointer (the wheel) sets it to "scroll": hover is off, but the
//   keyboard isn't driving, so the active row gets no focus ring (only a key earns that).
// - The first real move hands control to the pointer: the attribute goes and `onhover` gets the
//   row under the pointer, which becomes the one active row (keyboard and pointer share one
//   active index). The next key hands control back to the keyboard until the next real move.
import type { Attachment } from 'svelte/attachments'

/** Set on the list while a still pointer must not highlight anything. */
export const POINTER_IDLE_ATTR = 'data-pointer-idle'

/** POINTER_IDLE_ATTR's value when a scroll (not a key) took control from the pointer. */
export const POINTER_IDLE_SCROLL = 'scroll'

/** The rows `onhover` reports when no `rows` selector is given. */
export const POINTER_INTENT_ROWS =
	'[role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [data-index]'

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'AltGraph'])

type Point = { x: number; y: number }

interface Tracker {
	/** The last position seen per event type (pointermove and mousemove fire for one move). */
	last: Map<string, Point>
	/** Moves that changed the pointer's position. */
	real: WeakSet<Event>
	/** Moves with no earlier position in this window (the pointer just came in, or Chrome's move
	 * for a still pointer that a frame was just shown under). */
	fresh: WeakSet<Event>
}

const trackers = new WeakMap<Window, Tracker>()

function pointOf(event: MouseEvent): Point {
	// Screen coordinates don't change when content scrolls or a frame moves under a still pointer.
	// Fall back to client coordinates where screen ones are blanked (privacy modes, synthetic events).
	return event.screenX || event.screenY ?
			{ x: event.screenX, y: event.screenY }
		:	{ x: event.clientX, y: event.clientY }
}

/** Starts watching pointer moves in `win` (once per window). */
export function trackPointer(win: Window): Tracker {
	let tracker = trackers.get(win)
	if (tracker) return tracker
	const created: Tracker = { last: new Map(), real: new WeakSet(), fresh: new WeakSet() }
	const onMove = (event: Event) => {
		const point = pointOf(event as MouseEvent)
		const prev = created.last.get(event.type)
		created.last.set(event.type, point)
		// movementX/Y can't tell a fresh move apart: a move into a frame from its parent
		// reports no movement either, like Chrome's move for a still pointer.
		const { movementX, movementY } = event as MouseEvent
		if (prev ? prev.x !== point.x || prev.y !== point.y : movementX || movementY) created.real.add(event)
		else if (!prev) created.fresh.add(event)
	}
	// Once the pointer leaves the window (or the page hides), where it comes back is unknown: a
	// frame shown again under a still pointer gets a fresh move, not a real one.
	const forget = () => created.last.clear()
	const onOut = (event: Event) => {
		if (!(event as MouseEvent).relatedTarget) forget()
	}
	win.addEventListener('pointermove', onMove, { capture: true, passive: true })
	win.addEventListener('mousemove', onMove, { capture: true, passive: true })
	win.addEventListener('mouseout', onOut, { capture: true, passive: true })
	win.document?.addEventListener('visibilitychange', forget)
	trackers.set(win, created)
	return created
}

/**
 * True when this pointermove/mousemove moved the pointer. False for the moves a browser fires
 * when content scrolls or changes under a still pointer. A move with no earlier position in the
 * window counts as real here (a row's own handler); a list watched by `pointerIntent` waits for
 * the next one.
 */
export function isRealPointerMove(event: Event): boolean {
	const win = (event.target as Node | null)?.ownerDocument?.defaultView ?? globalThis.window
	if (!win) return false
	const tracker = trackPointer(win)
	return tracker.real.has(event) || tracker.fresh.has(event)
}

export interface PointerIntentOptions {
	/** The rows the pointer can make active (closest match to the event target). */
	rows?: string
	/** A real move landed on `row`: make it the active row. Called once per row entered. */
	onhover?: (row: HTMLElement, event: MouseEvent) => void
	/** Control changed hands: `true` when the keyboard took it back, `false` on a real move. */
	onidle?: (idle: boolean) => void
	/**
	 * Read only to restart the attachment: pass the list's results (or a key) so a list that
	 * re-renders under the pointer goes back to idle.
	 */
	resetOn?: unknown
}

export interface PointerIntentHandle {
	readonly idle: boolean
	/** Hand control back to the keyboard (e.g. after the list's contents changed). */
	setIdle(): void
	destroy(): void
}

/** The DOM half of `pointerIntent`, for lists built outside Svelte templates. */
export function watchPointerIntent(
	node: HTMLElement,
	options: PointerIntentOptions = {},
): PointerIntentHandle {
	const doc = node.ownerDocument
	const win = doc.defaultView ?? window
	const tracker = trackPointer(win)
	const rows = options.rows ?? POINTER_INTENT_ROWS
	let idle = false
	let lastRow: HTMLElement | null = null

	const set = (next: boolean, scrolled = false) => {
		if (next) lastRow = null
		if (next && !scrolled) node.setAttribute(POINTER_IDLE_ATTR, '')
		if (idle === next) return
		idle = next
		// A scroll while the keyboard drives (its own reveal, PageDown) keeps the keyboard's value.
		if (next) node.setAttribute(POINTER_IDLE_ATTR, scrolled ? POINTER_IDLE_SCROLL : '')
		else node.removeAttribute(POINTER_IDLE_ATTR)
		options.onidle?.(next)
	}
	idle = true
	node.setAttribute(POINTER_IDLE_ATTR, '')
	// A list opening under a pointer this window hasn't placed yet gets a move from Chrome at the
	// pointer's spot, sometimes well after it opens: a move with no earlier position only places it.
	const moved = (event: Event) => tracker.real.has(event)

	const onMove = (event: Event) => {
		if (!moved(event)) {
			// Nothing inside the list may act on a move that didn't move.
			event.stopPropagation()
			return
		}
		if (event.type !== 'pointermove') return
		set(false)
		const row = (event.target as Element | null)?.closest?.(rows) as HTMLElement | null
		if (!row || !node.contains(row) || row === lastRow) return
		lastRow = row
		options.onhover?.(row, event as MouseEvent)
	}
	const onDown = () => set(false)
	const onKey = (event: KeyboardEvent) => {
		if (!MODIFIERS.has(event.key)) set(true)
	}
	const onScroll = (event: Event) => {
		const target = event.target
		if (target === doc || (target instanceof Node && (target.contains(node) || node.contains(target))))
			set(true, true)
	}

	node.addEventListener('pointermove', onMove, true)
	node.addEventListener('mousemove', onMove, true)
	node.addEventListener('pointerdown', onDown, true)
	doc.addEventListener('keydown', onKey, true)
	doc.addEventListener('scroll', onScroll, { capture: true, passive: true })

	return {
		get idle() {
			return idle
		},
		setIdle: () => set(true),
		destroy() {
			node.removeEventListener('pointermove', onMove, true)
			node.removeEventListener('mousemove', onMove, true)
			node.removeEventListener('pointerdown', onDown, true)
			doc.removeEventListener('keydown', onKey, true)
			doc.removeEventListener('scroll', onScroll, true)
			node.removeAttribute(POINTER_IDLE_ATTR)
		},
	}
}

/**
 * `{@attach pointerIntent({ onhover })}` on a keyboard-navigable list or menu. See the top of
 * this file and design rule 21.
 */
export function pointerIntent(options: PointerIntentOptions = {}): Attachment<HTMLElement> {
	void options.resetOn
	return (node) => {
		const handle = watchPointerIntent(node, options)
		return () => handle.destroy()
	}
}

// Watch from load, so a list that opens later already knows where a still pointer is.
if (typeof window !== 'undefined') trackPointer(window)
