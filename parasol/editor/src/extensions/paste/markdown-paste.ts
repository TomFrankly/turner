/**
 * Pasting text: Markdown becomes real blocks, a web address becomes a link (or, on an empty line
 * of its own, a player, a clip or a picture). Copied rich text keeps its formatting instead of
 * being read as Markdown.
 *
 * A lone video or picture address becomes a block, and the Paste as menu (url-menu.ts) offers
 * the other form. The paste has its own Markdown test and reader (detect.ts, text-blocks.ts:
 * indented lists, `1)` `•` `☐` rows, tables, `<details>`, fence languages), blocks placed by
 * place.ts (an empty line or list row takes them at its depth), plain lines pasted into a list row become rows of its kind, and the
 * `markdownText` option (off: text pastes as text).
 */
import { Fragment, Slice } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { PasteHandler } from '../../core/extension'
import { runtimeOf } from '../../core/runtime'
import { standaloneUrl } from '../../markdown/parse'
import { containerAt } from '../../model/blocks'
import { insertBlocks } from '../../model/insert'
import { flatKind, isFlatListItem } from '../list'
import { looksLikeMarkdown } from './detect'
import { pasteFitted } from './fit'
import { linesAsRows } from './list-text'
import { placeBlocks } from './place'
import { textToBlocks } from './text-blocks'
import { blockFormOf, openUrlPaste } from './url-menu'

function htmlBody(html: string): HTMLElement {
	const doc = document.implementation.createHTMLDocument('')
	doc.body.innerHTML = html
	return doc.body
}

/** True when the HTML says nothing beyond the plain text it came with. */
function htmlAddsNothing(html: string, text: string): boolean {
	if (!html) return true
	return (htmlBody(html).textContent ?? '').trim() === text.trim()
}

/** True when the HTML carries formatting of its own (a copy from a page or a document, not from a code editor). */
function htmlIsRich(html: string): boolean {
	if (!html) return false
	return !!htmlBody(html).querySelector('a[href], img, ul, ol, h1, h2, h3, h4, h5, h6, table, blockquote, pre, strong, b, em, i, video, iframe')
}

function pasteUrlOntoSelection(view: EditorView, text: string): boolean {
	const href = standaloneUrl(text)
	const { from, to, empty } = view.state.selection
	if (!href || empty || !(view.state.selection.$from.parent.inlineContent)) return false
	view.dispatch(view.state.tr.addMark(from, to, view.state.schema.marks.link.create({ href })))
	return true
}

/**
 * A raw URL pasted at the caret becomes a link, except in code. On an empty line, a video page
 * becomes a player, and a clip's or a picture's address becomes the clip or the picture.
 */
function pasteUrlAtCaret(view: EditorView, text: string, html: string): boolean {
	if (!htmlAddsNothing(html, text)) return false
	const href = standaloneUrl(text)
	const { $from, empty } = view.state.selection
	if (!href || !empty || $from.parent.type.spec.code) return false
	const link = view.state.schema.marks.link
	if (!$from.parent.type.allowsMarkType(link)) return false
	const label = text.trim()
	if ($from.depth === containerAt($from).depth + 1 && $from.parent.content.size === 0) {
		const { nodes } = view.state.schema
		const form = blockFormOf(href)
		const block =
			form === 'embed' ? nodes.embed.create({ href })
			: form === 'video' ? nodes.video.create({ src: href })
			: form === 'image' ? nodes.image.create({ src: href })
			: null
		if (form && block) {
			const at = $from.before()
			insertBlocks(view, [block])
			// The menu offers the address as a link instead (url-menu.ts).
			view.dispatch(openUrlPaste(view.state.tr, href, label, form, at))
			return true
		}
	}
	const marks = [...$from.marks().filter((mark) => mark.type !== link), link.create({ href })]
	const tr = view.state.tr.replaceSelectionWith(view.state.schema.text(label, marks), false)
	// The menu offers the block the address can be, if any (url-menu.ts).
	view.dispatch(openUrlPaste(tr.removeStoredMark(link).scrollIntoView(), href, label, 'url', $from.pos))
	return true
}

/** Markdown text, and a lone web address, pasted. */
export function handleMarkdownPaste(view: EditorView, event: ClipboardEvent): boolean {
	const clipboardData = event.clipboardData
	const html = clipboardData?.getData('text/html') ?? ''
	const plain = clipboardData?.getData('text/plain') ?? ''
	// Code takes what is pasted as it is.
	if (view.state.selection.$from.parent.type.spec.code) return false

	if (pasteUrlOntoSelection(view, plain) || pasteUrlAtCaret(view, plain, html)) {
		event.preventDefault()
		return true
	}

	if (!plain || htmlIsRich(html)) return false
	if (runtimeOf(view.state)?.ctx.options.markdownText !== false && looksLikeMarkdown(plain)) {
		const nodes = textToBlocks(plain, view.state.schema)
		if (nodes?.length) {
			// One paragraph joins the line it is pasted into; anything more lands as blocks.
			if (nodes.length === 1 && nodes[0].type === view.state.schema.nodes.paragraph) {
				view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(nodes), 1, 1)).scrollIntoView())
			} else placeBlocks(view, nodes)
			event.preventDefault()
			return true
		}
	}
	return pasteLinesIntoRow(view, event, plain)
}

/** Plain lines pasted into a list row become rows of its kind, at depths relative to it. */
function pasteLinesIntoRow(view: EditorView, event: ClipboardEvent, plain: string): boolean {
	const row = view.state.selection.$from.parent
	const lines = plain.replace(/\r\n?/g, '\n').split('\n')
	if (!isFlatListItem(row) || lines.filter((l) => l.trim()).length < 2) return false
	const kind = flatKind(row)
	if (!pasteFitted(view, linesAsRows(lines, view.state.schema, kind))) return false
	event.preventDefault()
	return true
}

export const markdownPaste: PasteHandler = { name: 'markdown', priority: 290, handlePaste: handleMarkdownPaste }

/** The handler as a plugin of its own (the old markdownPaste.ts export). */
export const buildMarkdownPastePlugin = (): Plugin => new Plugin({ props: { handlePaste: handleMarkdownPaste } })
