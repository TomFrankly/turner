/**
 * Drawing the box: a press in the editor's margin that moves becomes a box, and every top-level
 * block it touches is selected as it changes; near a scrolling page's top or bottom the page
 * scrolls and the box keeps growing from where it began. A press on a container's own padding
 * (beside a quote's lines, inside its bar; a column's gutter) draws a box over that container's
 * blocks instead.
 */
import type { EditorView } from 'prosemirror-view'
import { containerAt, docContainer, type Container } from '../../model/blocks'
import { drawnBlocks, firstWhere } from '../../core/rects'
import { lineAtEnd, lineBetween, pressBelowLastBlock } from '../paragraph'
import { clear, dragging, focus, selectBlocks } from './state'

/** Presses that aren't the margin's: a block's own content, a control, a menu, a typed field. */
const NOT_HERE =
	'.pm-doc > *, button, a, input, textarea, select, label, [contenteditable]:not(.pm-doc), [role="menu"], [role="tab"], [role="separator"], .pm-float, [data-no-box-select]'
/** How far the pointer moves before a press becomes a box. */
const SLOP = 4

/** The element under `el` that scrolls up and down, if any. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
	for (let n: HTMLElement | null = el; n; n = n.parentElement) {
		const oy = getComputedStyle(n).overflowY
		if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n
	}
	return null
}

/** How far to scroll this frame: faster the deeper the pointer is in the top or bottom band. */
function edgeScroll(sc: HTMLElement, y: number, ms: number): number {
	const r = sc.getBoundingClientRect()
	const band = Math.max(56, Math.min(140, r.height * 0.24))
	const max = sc.scrollHeight - sc.clientHeight
	const depth = y < r.top + band && sc.scrollTop > 0 ? -(r.top + band - y) / band : y > r.bottom - band && sc.scrollTop < max ? (y - (r.bottom - band)) / band : 0
	if (!depth) return 0
	const k = Math.min(1, Math.abs(depth))
	const by = Math.sign(depth) * (480 + 2520 * k * k) * (ms / 1000)
	return by > 0 ? Math.min(by, max - sc.scrollTop) : Math.max(by, -sc.scrollTop)
}

/** True when the press was on a scrollbar of `el` (outside its client box). */
function onScrollbar(e: PointerEvent, el: HTMLElement) {
	const r = el.getBoundingClientRect()
	return e.clientX >= r.left + el.clientLeft + el.clientWidth || e.clientY >= r.top + el.clientTop + el.clientHeight
}

/** The container whose own element (not one of its blocks) is `el`: a press on its padding. */
function containerPressed(view: EditorView, el: HTMLElement): Container | null {
	if (!view.dom.contains(el) || el === view.dom) return null
	let inner: number
	try {
		inner = view.posAtDOM(el, 0)
	} catch {
		return null
	}
	const c = containerAt(view.state.doc.resolve(Math.min(inner, view.state.doc.content.size)))
	return c.depth > 0 && view.nodeDOM(c.start - 1) === el ? c : null
}

/**
 * Lets a press in `area` (the editor's margin: its host, or the page around it) draw a box over
 * the editor's blocks. Returns the clean-up.
 */
export function initBoxSelect(view: EditorView, area: HTMLElement): () => void {
	function down(e: PointerEvent) {
		if (e.button !== 0 || e.pointerType === 'touch') return
		const t = e.target as HTMLElement
		const inside = containerPressed(view, t)
		if (!area.contains(t) || (!inside && t.closest(NOT_HERE)) || onScrollbar(e, t)) return
		// Whose blocks the box takes: the pressed container's, else the page's.
		const scope = inside ? inside.start : 0
		// No text selection or caret from this press: it's the start of a box, or a click on nothing.
		// (A click below the last block types on a line there, and one between two blocks puts the caret
		// in the nearer one's line: paragraph/click-below.ts, click-between.ts.)
		e.preventDefault()
		const below = !inside && pressBelowLastBlock(view, e)
		const sc = scrollerOf(area)
		// Where the box began, in the page's content, so scrolling carries it along.
		const sx = e.clientX + (sc?.scrollLeft ?? 0)
		const sy = e.clientY + (sc?.scrollTop ?? 0)
		let px = e.clientX
		let py = e.clientY
		let box: HTMLDivElement | null = null
		let raf = 0
		let last = 0
		let shown: string | null = null
		clear(view)

		const update = () => {
			const x0 = sx - (sc?.scrollLeft ?? 0)
			const y0 = sy - (sc?.scrollTop ?? 0)
			const l = Math.min(x0, px)
			const top = Math.min(y0, py)
			const r = Math.max(x0, px)
			const b = Math.max(y0, py)
			// Drawn only inside the page, not over its bar or past its edges.
			const v = (sc ?? area).getBoundingClientRect()
			const cl = Math.max(l, v.left)
			const ct = Math.max(top, v.top)
			Object.assign(box!.style, { left: `${cl}px`, top: `${ct}px`, width: `${Math.max(0, Math.min(r, v.right) - cl)}px`, height: `${Math.max(0, Math.min(b, v.bottom) - ct)}px` })
			const hit: number[] = []
			const { doc } = view.state
			const c = scope ? containerAt(doc.resolve(Math.min(scope, doc.content.size))) : docContainer(doc)
			// The blocks as drawn (measured once per layout), from the first one reaching the box's top.
			const list = drawnBlocks(view, c)
			for (let i = firstWhere(list, (d) => d.rect.bottom >= top); i < list.length; i++) {
				const d = list[i]
				if (!d) continue
				const q = d.rect
				if (q.top > b) break
				if (q.right >= l && q.left <= r && q.bottom >= top) hit.push(d.pos)
			}
			const sig = hit.join(',')
			if (sig !== shown) {
				shown = sig
				selectBlocks(view, hit)
			}
		}
		const tick = (ts: number) => {
			const by = sc ? edgeScroll(sc, py, last ? Math.min(64, ts - last) : 16) : 0
			last = ts
			if (by && sc) {
				sc.scrollTop += by
				update()
			}
			raf = requestAnimationFrame(tick)
		}
		const move = (ev: PointerEvent) => {
			px = ev.clientX
			py = ev.clientY
			if (!box) {
				if (Math.hypot(px - e.clientX, py - e.clientY) < SLOP) return
				box = document.createElement('div')
				box.className = 'pm-select-box'
				box.dataset.testid = 'editor-select-box'
				;(view.dom.closest('.parasol-desktop') ?? document.body).append(box)
				window.getSelection()?.removeAllRanges()
				dragging.add(view)
				focus(view)
				raf = requestAnimationFrame(tick)
			}
			ev.preventDefault()
			update()
		}
		const swallow = (c: Event) => c.stopPropagation()
		const up = (ev: PointerEvent) => {
			removeEventListener('pointermove', move)
			removeEventListener('pointerup', up)
			removeEventListener('pointercancel', up)
			cancelAnimationFrame(raf)
			dragging.delete(view)
			if (!box) {
				if (below) lineAtEnd(view)
				else if (t === view.dom && ev.type === 'pointerup') lineBetween(view, e)
				return
			}
			box.remove()
			// The click that ends a drag isn't a click on the page (which would put the caret there).
			addEventListener('click', swallow, { capture: true, once: true })
			setTimeout(() => removeEventListener('click', swallow, { capture: true }), 0)
		}
		addEventListener('pointermove', move)
		addEventListener('pointerup', up)
		addEventListener('pointercancel', up)
	}
	area.addEventListener('pointerdown', down)
	return () => {
		area.removeEventListener('pointerdown', down)
		clear(view)
	}
}
