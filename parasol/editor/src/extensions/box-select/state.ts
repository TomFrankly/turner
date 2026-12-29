/**
 * The box selection's state: which top-level blocks are selected (as node decorations, so they
 * map through edits), and the helpers the plugin, the drawing and the block menu share.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { setIn } from '../../core/decorations'
import { nodeAt } from '../../model/blocks'
import { expandWithListChildren } from '../list'

export type BoxState = {
	decos: DecorationSet
	/** Where the blocks a delete removed were: the undo that brings them back selects them again. */
	restore: number[]
}
export type BoxMeta = { set: number[]; deleted?: undefined } | { deleted: number[]; set?: undefined }

export const key = new PluginKey<BoxState>('box-select')

export const decosOf = (state: EditorState) => key.getState(state)?.decos ?? DecorationSet.empty

export function blockDecos(doc: PMNode, positions: Iterable<number>): DecorationSet {
	const decos: Decoration[] = []
	for (const pos of positions) {
		const node = nodeAt(doc, pos)
		if (node) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'pm-block-selected' }))
	}
	return setIn(doc, decos)
}

/** Where the selected blocks start, in document order. */
export const selectedBlocks = (state: EditorState): number[] =>
	decosOf(state)
		.find()
		.map((d) => d.from)
		.sort((a, b) => a - b)

const some = new WeakMap<DecorationSet, boolean>()
export function hasBlockSelection(state: EditorState): boolean {
	const set = decosOf(state)
	let has = some.get(set)
	if (has === undefined) some.set(set, (has = set.find().length > 0))
	return has
}

/** Selects these top-level blocks (and their list rows' children); an empty list lets go. */
export function selectBlocks(view: EditorView, positions: number[]) {
	view.dispatch(selectBlocksTr(view.state, positions))
}

/** The change `selectBlocks` makes, for a command to dispatch. */
export function selectBlocksTr(state: EditorState, positions: number[]): Transaction {
	const set = positions.length ? expandWithListChildren(state.doc, positions) : []
	return state.tr.setMeta(key, { set } satisfies BoxMeta).setMeta('addToHistory', false)
}

/** Selects these blocks as part of another change (a move): positions in that change's document. */
export const withBlockSelection = (tr: Transaction, positions: number[]) => tr.setMeta(key, { set: positions } satisfies BoxMeta)

/** Editors whose block menu is open: the selection stays while focus is in the menu. */
export const held = new WeakSet<EditorView>()
/** Keeps the selected blocks while focus is elsewhere (the block menu), or lets that go. */
export function holdBlockSelection(view: EditorView, hold: boolean) {
	if (hold) held.add(view)
	else held.delete(view)
}

export const clear = (view: EditorView) => hasBlockSelection(view.state) && selectBlocks(view, [])


/** Editors with a box being drawn: focus moving into them mid-drag mustn't let go. */
export const dragging = new WeakSet<EditorView>()


export function focus(view: EditorView) {
	if (!view.hasFocus()) view.dom.focus({ preventScroll: true })
}
