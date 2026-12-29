/**
 * Undo and redo put the box selection back: each undo step remembers which blocks were
 * selected before it and after it, by block id (a position where a block has none), so undoing a
 * move, a Turn into or a delete of selected blocks selects them again wherever the caret went
 * since, and redo selects what the step left selected. A step made with no blocks selected lets a
 * selection go when it's undone, as the caret goes back into the text.
 *
 * prosemirror-history keeps the text selection with each step; this keeps the blocks beside it,
 * one entry per step in the same order (`undoDepth` is how many are done). Its state runs after
 * the history's (priority -1: the history is 0), so it reads the depth the change left.
 */
import { isHistoryTransaction, undoDepth } from 'prosemirror-history'
import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { nodeAt } from '../../model/blocks'
import { blockIdAt, blockPlaces, findBlockById } from '../../model/ids'
import { selectedBlocks, withBlockSelection } from './state'

/** A selected block: its id, or `#pos` for one without. */
type Mark = string
type Entry = { before: Mark[]; after: Mark[] }
type Memory = { entries: Entry[]; restore: Mark[] | null }

const memoryKey = new PluginKey<Memory>('box-select-undo')

const marks = (state: EditorState): Mark[] => selectedBlocks(state).map((pos) => blockIdAt(state.doc, pos) ?? `#${pos}`)

function positions(doc: PMNode, list: Mark[]): number[] {
	const out: number[] = []
	// The page is gone through once for many of them.
	const places = list.length > 1 ? blockPlaces(doc) : null
	for (const m of list) {
		const pos = m.startsWith('#') ? Number(m.slice(1)) : places ? places.get(m) : findBlockById(doc, m)?.pos
		// (Past the end when text above a block without an id was taken out elsewhere: `nodeAt` throws there.)
		if (pos !== undefined && pos < doc.content.size && nodeAt(doc, pos)) out.push(pos)
	}
	return out.sort((a, b) => a - b)
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i])

export function blockSelectionUndo(): Plugin<Memory> {
	return new Plugin<Memory>({
		key: memoryKey,
		state: {
			init: () => ({ entries: [], restore: null }),
			apply(tr, prev, old, next) {
				const was = undoDepth(old)
				const now = undoDepth(next)
				if (isHistoryTransaction(tr)) {
					// An undo takes back step `now` (it puts back what was selected before it); a redo does step `now - 1` again.
					const entry = now < was ? prev.entries[now] : now > was ? prev.entries[now - 1] : undefined
					return { entries: prev.entries, restore: entry ? (now < was ? entry.before : entry.after) : null }
				}
				if (!tr.docChanged || tr.getMeta('addToHistory') === false) return prev.restore ? { ...prev, restore: null } : prev
				// A new step: anything that could have been redone is gone.
				if (now > was) return { entries: [...prev.entries.slice(0, was), { before: marks(old), after: marks(next) }], restore: null }
				// More of the newest step (typing on, a command's later change, an appended one).
				const last = prev.entries[now - 1]
				if (!last) return prev.restore ? { ...prev, restore: null } : prev
				return { entries: [...prev.entries.slice(0, now - 1), { before: last.before, after: marks(next) }], restore: null }
			},
		},
		appendTransaction(_trs, _old, state) {
			const restore = memoryKey.getState(state)?.restore
			if (!restore) return null
			const want = positions(state.doc, restore)
			if (same(want, selectedBlocks(state))) return null
			return withBlockSelection(state.tr, want).setMeta('addToHistory', false)
		},
	})
}
