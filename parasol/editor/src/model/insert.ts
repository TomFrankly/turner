/**
 * Puts blocks where the caret is: in place of an empty line, otherwise after the block the caret
 * is in (in its container: in a quote, among the quote's lines), with a line to type on after a
 * picture or a clip at the end. What a pasted Markdown text, a pasted address and an uploaded file
 * use to land.
 */
import type { Node } from 'prosemirror-model'
import { Selection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { blockAt, containerAt } from './blocks'

/** Puts blocks where the caret is: in place of an empty line, otherwise after the block the caret is in. */
export function insertBlocks(view: EditorView, blocks: Node[]): void {
	const { state } = view
	let tr = state.tr
	if (!state.selection.empty) tr = tr.deleteSelection()
	const $at = tr.selection.$from
	const inside = $at.depth > containerAt($at).depth
	const block = inside ? blockAt($at) : null
	const top = block?.node ?? null
	const emptyLine = !!top && top.isTextblock && top.content.size === 0 && !top.type.spec.code
	const from = block ? block.pos : $at.pos
	const to = block ? block.pos + block.node.nodeSize : $at.pos
	// Always leave a line to type on after a picture or a clip at the end of its container.
	const last = blocks.at(-1)!
	const c = containerAt(tr.doc.resolve(from))
	const atEnd = to >= c.start + c.node.content.size
	const nodes = last.isTextblock || !atEnd ? blocks : [...blocks, state.schema.nodes.paragraph.create()]
	if (emptyLine) tr = tr.replaceWith(from, to, nodes)
	else tr = tr.insert(to, nodes)
	const end = (emptyLine ? from : to) + blocks.reduce((n, b) => n + b.nodeSize, 0)
	try {
		tr.setSelection(Selection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), last.isTextblock ? -1 : 1))
	} catch {
		/* keep the default selection */
	}
	view.dispatch(tr.scrollIntoView())
}
