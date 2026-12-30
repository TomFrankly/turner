/**
 * The keys of a list you pick from while typing in a field above it (the command palette). Pure:
 * the caller owns the highlight and the field, and acts on what this returns.
 * Unit tested in list-keys.test.ts.
 *
 * - ↑ ↓ move one row and wrap at the ends; with ⌘ (Ctrl off a Mac) they go to the ends.
 * - Ctrl+N and Ctrl+P move down and up too, on a Mac, as in every Mac list.
 * - PageUp / PageDown move a page; Home / End go to the ends while the field is empty (or with Ctrl).
 * - In a grid, ← → move across and ↑ ↓ to the row above or below (`grid` says where); ← → with a
 *   modifier held stay the field's.
 * - ↵ chooses the row; with ⌘ held it chooses it "apart" (in a new tab, say).
 * - Nothing while an IME is composing: its keys pick the characters.
 */

export type ListKeyEvent = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & { isComposing?: boolean; keyCode?: number }
export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

export type ListState = {
	/** The highlighted row. */
	active: number
	/** How many rows there are. */
	count: number
	/** Whether the field has text in it: Home and End are then the field's. */
	typed: boolean
	mac: boolean
	/** How many rows PageUp and PageDown move. */
	pageRows: () => number
	/** For a grid of tiles: the row the arrow key goes to. */
	grid?: (key: GridKey) => number
}

/** What a key asks for: a row to highlight, or the highlighted row chosen. Null: not the list's key. */
export type ListKey = { to: number } | { choose: 'here' | 'apart' } | null

export function listKey(e: ListKeyEvent, list: ListState): ListKey {
	if (e.isComposing || e.keyCode === 229) return null
	const { active, count: n, mac, grid } = list
	const last = Math.max(0, n - 1)
	const mod = mac ? e.metaKey : e.ctrlKey
	const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
	const next = () => (!n ? 0 : grid ? grid('ArrowDown') : (active + 1) % n)
	const prev = () => (!n ? 0 : grid ? grid('ArrowUp') : (active - 1 + n) % n)
	switch (e.key) {
		case 'ArrowLeft':
		case 'ArrowRight':
			return grid && n && plain ? { to: grid(e.key) } : null
		case 'ArrowDown':
			return { to: mod ? last : next() }
		case 'ArrowUp':
			return { to: mod ? 0 : prev() }
		case 'n':
		case 'p':
			if (!mac || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null
			return { to: e.key === 'n' ? next() : prev() }
		case 'PageDown':
			return { to: Math.min(last, active + list.pageRows()) }
		case 'PageUp':
			return { to: Math.max(0, active - list.pageRows()) }
		case 'Home':
			return list.typed && !e.ctrlKey ? null : { to: 0 }
		case 'End':
			return list.typed && !e.ctrlKey ? null : { to: last }
		case 'Enter':
			return n ? { choose: mod ? 'apart' : 'here' } : null
		default:
			return null
	}
}

/** The rows a list shows at once, less one: what PageUp and PageDown move by. */
export function rowsPerPage(list: HTMLElement | null | undefined, rowSelector = '[data-index]'): number {
	const row = list?.querySelector<HTMLElement>(rowSelector)
	return Math.max(1, Math.floor((list?.clientHeight ?? 0) / (row?.offsetHeight || 32)) - 1)
}
