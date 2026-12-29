/**
 * Box selection of whole blocks, as in Notion: press anywhere beside or between the blocks (the
 * page's margin, the space below the last line, the gap between two blocks) and drag a box; every
 * top-level block it touches is selected, live, as the box changes. A list row takes its sub-rows
 * along. Near the top or bottom of a scrolling page the page scrolls and the box keeps growing
 * from where it began. A press between two blocks that doesn't move puts the caret in the nearer
 * one's line; one under the last starts a line there.
 *
 * With blocks selected: Backspace or Delete removes them (⌘Z brings them back, still selected),
 * ⌘C and ⌘X copy and cut them, ⌘Enter checks the to-dos among them, ↑ ↓ move the selection a
 * block (⇧ grows it), Enter goes back to typing at the end of the last one, Escape or a click
 * anywhere lets go, and any other key lets go and types as usual.
 *
 * No Notion block ids (undo finds the blocks by position, which an undo restores
 * exactly), no data-item cards, formula clipboard or block menu. Drawn like the data views' box
 * (@parasolui/views parts/marquee.ts).
 *
 *   plugins: [..., boxSelectPlugin()]
 *   const stop = initBoxSelect(view, area) // the element a press may start a box in (draw.ts)
 *
 * Moved here from boxSelect.ts in the restructure and split: state.ts, draw.ts.
 */
import { Plugin, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { isHistoryTransaction } from 'prosemirror-history'
import { DecorationSet, type EditorView } from 'prosemirror-view'
import { showBoxes } from '../../core/block-boxes'
import { forView } from '../../core/decorations'
import { blockOf, blockStarts, deleteBlockRanges, nodeAt, nodesAt } from '../../model/blocks'
import { fillClipboard } from '../clipboard'
import { outdentSurvivingListChildren, toggleTodosAt } from '../list'
import { blockDecos, clear, decosOf, dragging, focus, hasBlockSelection, held, key, selectBlocks, selectedBlocks, type BoxMeta, type BoxState } from './state'

function ranges(state: EditorState) {
	return selectedBlocks(state).flatMap((from) => {
		const node = nodeAt(state.doc, from)
		return node ? [{ from, to: from + node.nodeSize }] : []
	})
}

/** Removes the selected blocks; undo brings them back selected. */
function deleteSelected(view: EditorView) {
	const doc = view.state.doc
	const gone = ranges(view.state)
	if (!gone.length) return
	let tr = view.state.tr
	// The selected blocks are in one container (a box, a click and a key all select in one).
	const container = blockOf(doc, gone[0].from)?.container
	if (container) deleteBlockRanges(tr, container, gone)
	else for (const r of [...gone].reverse()) tr = tr.delete(r.from, r.to)
	outdentSurvivingListChildren(tr, doc, gone, 0)
	const at = Math.min(tr.mapping.map(gone[0].from), tr.doc.content.size)
	tr = tr.setSelection(TextSelection.near(tr.doc.resolve(at), 1))
	view.dispatch(tr.setMeta(key, { deleted: gone.map((r) => r.from) } satisfies BoxMeta).scrollIntoView())
	focus(view)
}

/** ↑ ↓: the block above or below (in the same container) becomes the selection; with ⇧ it joins it. */
function step(view: EditorView, dir: -1 | 1, grow: boolean) {
	const sel = selectedBlocks(view.state)
	const first = sel[0]
	const last = sel[sel.length - 1]
	const container = blockOf(view.state.doc, first)?.container
	if (!container) return
	let target: number | null = null
	blockStarts(container).forEach((pos) => {
		if (dir === 1 && pos > last && target === null) target = pos
		if (dir === -1 && pos < first) target = pos
	})
	if (target === null) return
	selectBlocks(view, grow ? [...sel, target] : [target])
	const dom = view.nodeDOM(target)
	if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'nearest' })
}

/** Enter: back to typing, at the end of the last selected block. */
function typeAtEnd(view: EditorView) {
	const sel = selectedBlocks(view.state)
	const last = sel[sel.length - 1]
	const node = view.state.doc.nodeAt(last)
	if (!node) return
	const at = node.isTextblock ? last + node.nodeSize - 1 : last + node.nodeSize
	const tr = view.state.tr.setMeta(key, { set: [] } satisfies BoxMeta)
	tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size)), node.isTextblock ? -1 : 1))
	view.dispatch(tr.scrollIntoView())
	focus(view)
}

/** Puts the selected blocks on the clipboard as a block copy does (clipboard.ts): list rows as nested lists, Markdown as text. */
function copy(view: EditorView, event: ClipboardEvent): boolean {
	const nodes = nodesAt(view.state.doc, selectedBlocks(view.state))
	if (!nodes.length || !event.clipboardData) return false
	event.preventDefault()
	fillClipboard(event.clipboardData, nodes, view)
	return true
}

export function boxSelectPlugin(): Plugin<BoxState> {
	return new Plugin<BoxState>({
		key,
		state: {
			init: () => ({ decos: DecorationSet.empty, restore: [] }),
			apply(tr: Transaction, prev: BoxState): BoxState {
				const meta = tr.getMeta(key) as BoxMeta | undefined
				if (meta?.deleted) return { decos: DecorationSet.empty, restore: meta.deleted }
				if (meta?.set) return { decos: blockDecos(tr.doc, meta.set), restore: [] }
				if (isHistoryTransaction(tr) && prev.restore.length) return { decos: blockDecos(tr.doc, prev.restore), restore: [] }
				return { decos: prev.decos.map(tr.mapping, tr.doc), restore: tr.docChanged && !isHistoryTransaction(tr) ? [] : prev.restore }
			},
		},
		props: {
			decorations: (state) => forView(decosOf(state)),
			handleKeyDown(view, e) {
				if (!hasBlockSelection(view.state)) return false
				if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) return false
				const mod = e.metaKey || e.ctrlKey
				if (e.key === 'Escape') return (clear(view), true)
				if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !mod && !e.altKey) return (step(view, e.key === 'ArrowUp' ? -1 : 1, e.shiftKey), true)
				if (e.key === 'Enter' && !mod && !e.altKey && !e.shiftKey) return (typeAtEnd(view), true)
				if (e.key === 'Backspace' || e.key === 'Delete') return (deleteSelected(view), true)
				// ⌘Enter checks the selected to-dos, or unchecks them if all are; they stay selected.
				if (e.key === 'Enter' && mod && !e.altKey && !e.shiftKey) {
					const sel = selectedBlocks(view.state)
					const tr = toggleTodosAt(view.state, sel)
					// The blocks are where they were (only their attrs change); selected again, as a changed node loses its decoration.
					if (tr) return (view.dispatch(tr.setMeta(key, { set: sel } satisfies BoxMeta)), true)
				}
				// Copy, cut and undo keep the selection (the clipboard events below do the work); so do
				// the block keys (⌘/ for the block menu, ⌥⇧↑ ⌥⇧↓ to move them), which act on it.
				if (mod && ['c', 'x', 'z', 'y', '/'].includes(e.key.toLowerCase())) return false
				if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return false
				clear(view)
				return false
			},
			handleDOMEvents: {
				copy: (view, e) => copy(view, e),
				cut(view, e) {
					if (!copy(view, e)) return false
					deleteSelected(view)
					return true
				},
				// A press in a block goes back to editing text there. A right-click doesn't: the
				// editor's right-click menu (ui/EditorMenu.svelte) acts on the selected blocks.
				mousedown(view, e) {
					if (!secondaryPress(e)) clear(view)
					return false
				},
				blur(view) {
					if (!dragging.has(view) && !held.has(view)) clear(view)
					return false
				},
			},
		},
		view(editor) {
			const sync = (state: EditorState) => {
				editor.dom.classList.toggle('is-block-selected', hasBlockSelection(state))
				showBoxes(editor, 'selected', selectedBlocks(state))
			}
			sync(editor.state)
			return {
				update: (v, prev) => (v.state.doc !== prev.doc || decosOf(v.state) !== decosOf(prev)) && sync(v.state),
				destroy() {
					editor.dom.classList.remove('is-block-selected')
					showBoxes(editor, 'selected', [])
				},
			}
		},
	})
}

/** A right-click, or a Control-click on a Mac (both open the context menu). */
export const secondaryPress = (e: MouseEvent): boolean =>
	e.button === 2 || (e.button === 0 && e.ctrlKey && !e.metaKey && typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform))
