// The combobox + listbox wiring every searchable list needs, so a screen reader hears the active
// row the way a sighted user sees it (audit pattern 3: the highlight was a class nobody heard).
//
// Two halves, both pure (no DOM, no state), so another platform can port them from this file:
//
// - ARIA attributes: `comboboxProps` for the search input, `listboxProps` for the list,
//   `optionProps` for each row, `groupProps` for a section. They return plain attribute records.
// - Paging: `listKeyMove` maps a key to a move, `moveIndex` applies it to the active index
//   (wrap, Home/End, PageUp/PageDown, skipping rows that can't be chosen).
//
//   <input {...comboboxProps({ listId: 'jump', activeIndex, expanded: open, label: 'Jump to' })} />
//   <div {...listboxProps({ id: 'jump', label: 'Results' })}>
//     {#each sections as section}
//       <div {...groupProps(`jump-h-${section.key}`)}>
//         <div id="jump-h-{section.key}">{section.title}</div>   <!-- the header is plain text -->
//         {#each section.rows as row}
//           <div {...optionProps('jump', row.index, { selected: row.index === activeIndex })}>…</div>
//         {/each}
//       </div>
//     {/each}
//   </div>
//   <button>Clear</button>                                        <!-- buttons go outside -->
//
// A listbox holds only options and groups. Buttons, headers with actions and chips go outside the
// listbox (or reach the row through its ⋯ menu: `menuKey`, list-key-scope.ts). The focus stays on
// the input; `aria-activedescendant` names the row. Unit tested in listbox-combobox.test.ts.

export type AriaAttrs = Record<string, string | number | undefined>

/** The DOM id of the option at `index` in the list `listId`. */
export function optionId(listId: string, index: number): string {
	return `${listId}-option-${index}`
}

/**
 * Attributes for the list's search input (the combobox). `aria-activedescendant` names the active
 * option while the list is open and something is active (activeIndex >= 0).
 */
export function comboboxProps({
	listId,
	activeIndex,
	expanded = true,
	label,
}: {
	listId: string
	/** The active row's index, or -1 for none. */
	activeIndex: number
	/** Whether the list is showing. An always-visible list is `true`. */
	expanded?: boolean
	label?: string
}): AriaAttrs {
	return {
		role: 'combobox',
		'aria-controls': listId,
		'aria-expanded': String(expanded),
		'aria-autocomplete': 'list',
		'aria-haspopup': 'listbox',
		'aria-activedescendant': expanded && activeIndex >= 0 ? optionId(listId, activeIndex) : undefined,
		'aria-label': label,
	}
}

/** Attributes for the list element. */
export function listboxProps({ id, label, labelledby }: { id: string; label?: string; labelledby?: string }): AriaAttrs {
	return { id, role: 'listbox', 'aria-label': label, 'aria-labelledby': label ? undefined : labelledby }
}

/**
 * Attributes for one option (`selected` = the active descendant, so the row also gets `data-highlight`). `setsize` and `posinset` matter when rows are windowed or filtered
 * out of the DOM; with only `setsize` given, `posinset` is `index + 1`.
 */
export function optionProps(
	listId: string,
	index: number,
	{
		selected,
		disabled,
		setsize,
		posinset,
	}: { selected: boolean; disabled?: boolean; setsize?: number; posinset?: number },
): AriaAttrs {
	return {
		id: optionId(listId, index),
		role: 'option',
		'aria-selected': String(selected),
		// The active descendant is the pointer / arrow-key highlight, not a chosen value: High Contrast outlines it 1px like a hover.
		// A list that shows a chosen value with aria-selected (ListPane) clears this after the spread.
		'data-highlight': selected ? '' : undefined,
		'aria-disabled': disabled ? 'true' : undefined,
		'aria-setsize': setsize,
		'aria-posinset': setsize !== undefined ? (posinset ?? index + 1) : posinset,
	}
}

/** Attributes for a section: `labelId` is the id of its header text. */
export function groupProps(labelId: string): AriaAttrs {
	return { role: 'group', 'aria-labelledby': labelId }
}

/** A move of the active index. */
export type ListMove = number | 'first' | 'last' | 'pageUp' | 'pageDown'

type KeyLike = Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>>

/**
 * The move a key makes in a vertical list, or null when the key isn't one. Keys with ⌘, Ctrl or
 * Alt belong to something else. Home and End are the list's only when the caller says so
 * (`homeEnd`): in a search field they move the caret.
 */
export function listKeyMove(event: KeyLike, { homeEnd = false }: { homeEnd?: boolean } = {}): ListMove | null {
	if (event.altKey || event.ctrlKey || event.metaKey) return null
	switch (event.key) {
		case 'ArrowDown':
			return 1
		case 'ArrowUp':
			return -1
		case 'PageDown':
			return 'pageDown'
		case 'PageUp':
			return 'pageUp'
		case 'Home':
			return homeEnd ? 'first' : null
		case 'End':
			return homeEnd ? 'last' : null
		default:
			return null
	}
}

export type MoveOptions = {
	/** Wrap past the ends for a step (default true). Pages and Home/End never wrap. */
	loop?: boolean
	/** Rows a page moves (default 8). */
	pageSize?: number
	/** Rows that can't be chosen (disabled, headers) return false and are skipped. */
	isSelectable?: (index: number) => boolean
}

/**
 * The new active index after `move`, in a list of `count` rows. -1 when nothing can be chosen.
 * From no active row (-1) a step down lands on the first row and a step up on the last.
 * Steps wrap (unless `loop: false`); pages and Home/End stop at the ends, landing on the nearest
 * choosable row.
 */
export function moveIndex(current: number, move: ListMove, count: number, options: MoveOptions = {}): number {
	const { loop = true, pageSize = 8, isSelectable = () => true } = options
	if (count <= 0) return -1
	const ok = (i: number) => i >= 0 && i < count && isSelectable(i)
	const nearest = (from: number, dir: 1 | -1): number => {
		for (let i = from; i >= 0 && i < count; i += dir) if (ok(i)) return i
		return -1
	}
	if (move === 'first') return nearest(0, 1)
	if (move === 'last') return nearest(count - 1, -1)
	if (move === 'pageUp' || move === 'pageDown') {
		const dir = move === 'pageDown' ? 1 : -1
		const base = current < 0 ? (dir === 1 ? -1 : count) : current
		const target = Math.max(0, Math.min(count - 1, base + dir * pageSize))
		// Land on the nearest choosable row at or past the target, else back toward where we were.
		const found = nearest(target, dir)
		return found >= 0 ? found : nearest(target, dir === 1 ? -1 : 1)
	}
	const dir = move < 0 ? -1 : 1
	if (current < 0) return dir === 1 ? nearest(0, 1) : nearest(count - 1, -1)
	let index = current
	for (let steps = Math.abs(move); steps > 0; steps--) {
		let next = index
		let found = false
		for (let tries = 0; tries < count; tries++) {
			next += dir
			if (next < 0 || next >= count) {
				if (!loop) break
				next = (next + count) % count
			}
			if (ok(next)) {
				found = true
				break
			}
		}
		if (!found) break
		index = next
	}
	return index
}
