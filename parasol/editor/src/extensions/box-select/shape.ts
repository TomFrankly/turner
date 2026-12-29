/**
 * What a click makes the block selection: a grip click selects its block (a click inside the
 * selection keeps it), Shift+click selects every block from the selection to the clicked one,
 * ⌘⇧ click adds or takes away one block, and a text selection across blocks becomes those
 * blocks, at the clicked block's depth or deeper. Pure: state and a block start in, the block
 * starts to select out (`selectBlocks` adds the blocks nested under them). A selection stays in
 * one container (model/blocks.ts): a click on a block in another one selects there instead, or,
 * when it is inside one of the selected container's blocks, takes that block.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { blockOf, blockRange, blockSet, holds, nodeAt, posOf, type Container } from '../../model/blocks'
import { groupEnd, rowOf } from '../list'
import { selectedBlocks } from './state'

/** The child indices from `a` to `b`, either way round. */
const span = (a: number, b: number) => Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => Math.min(a, b) + k)

const startsOf = (c: Container, indices: number[]) => [...new Set(indices)].filter((i) => i >= 0 && i < c.node.childCount).sort((a, b) => a - b).map((i) => posOf(c, i))

/** The index of the block of `c` that holds `pos` (a block start anywhere inside it), or -1. */
function indexIn(doc: PMNode, c: Container, pos: number): number {
	const $pos = doc.resolve(pos)
	return holds(c, $pos) && $pos.index(c.depth) < c.node.childCount ? $pos.index(c.depth) : -1
}

/** The blocks a text selection runs across (block starts, in the innermost container holding both ends), or [] when it stays in one block. */
export function textSelectionBlocks(state: EditorState): number[] {
	const { $from, $to, empty } = state.selection
	if (empty) return []
	const range = blockRange($from, $to)
	return range && range.last > range.first ? startsOf(range.container, span(range.first, range.last)) : []
}

/** The selection's container and indices; for the block at `pos` outside it, that block alone. */
function current(state: EditorState, pos: number): { c: Container; sel: number[]; index: number } | null {
	const found = blockSet(state.doc, selectedBlocks(state))
	if (found) {
		const index = indexIn(state.doc, found.container, pos)
		if (index >= 0) return { c: found.container, sel: found.indices, index }
	}
	const block = blockOf(state.doc, pos)
	return block && { c: block.container, sel: [], index: block.index }
}

/** Shift+click: every block from the selection's nearer end to the block at `pos`. */
export function extendedSelection(state: EditorState, pos: number): number[] {
	const at = current(state, pos)
	if (!at) return []
	const { c, sel, index } = at
	if (!sel.length) return startsOf(c, [index])
	const first = sel[0]
	const last = sel[sel.length - 1]
	return startsOf(c, index < first ? span(index, last) : span(first, index))
}

/** ⌘⇧ click: the block joins the selection, or leaves it if it was in it (its nested blocks too). */
export function toggledSelection(state: EditorState, pos: number): number[] {
	const at = current(state, pos)
	if (!at) return []
	const { c, sel, index } = at
	if (!sel.includes(index)) return startsOf(c, [...sel, index])
	const gone = new Set(span(index, groupEnd(c.node, index) - 1))
	return startsOf(c, sel.filter((i) => !gone.has(i)))
}

/**
 * A grip click on the block at `pos`: Shift extends the selection; a click on a selected block
 * keeps the selection; a text selection across blocks that takes this one becomes a block
 * selection of those at its depth or deeper; else this block alone.
 */
export function gripSelection(state: EditorState, pos: number, shift = false): number[] {
	if (shift) return extendedSelection(state, pos)
	const selected = selectedBlocks(state)
	if (selected.includes(pos)) return selected.filter((p) => blockOf(state.doc, p))
	const spanned = textSelectionBlocks(state)
	const block = blockOf(state.doc, pos)
	if (!block) return []
	if (spanned.includes(pos)) {
		const depth = rowOf(block.node).depth
		return [pos, ...spanned.filter((p) => rowOf(nodeAt(state.doc, p)!).depth >= depth)].sort((a, b) => a - b).filter((p, k, all) => p !== all[k - 1])
	}
	return [pos]
}
