/**
 * The menu after a pasted web address, as Notion's "Paste as" menu: the address pasted as a link
 * (URL) or as the block it can be (Embed for a video page, Video for a clip's address, Image for a
 * picture's). The paste itself lands as before (a block on an empty line, a link anywhere else);
 * the menu offers the other form, and only when there is one, so a plain page's address pastes
 * with no menu. Arrows move the highlight, Enter or Tab picks, Escape closes it; any other key,
 * click or change closes it and keeps the paste as it is. Picking is an undo step of its own.
 *
 * Notion's Mention and Bookmark aren't offered: the editor has no web-page mention or bookmark
 * block yet.
 * The menus extension reports the state (`MenuState.url`) and ui/UrlPasteMenu.svelte draws it.
 */
import { closeHistory } from 'prosemirror-history';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { afterBlock, containerAt } from '../../model/blocks';
import { embedUrl, isClipUrl, isPictureUrl } from '../media';

/** What a pasted address can be: a link, or a block. */
export type UrlForm = 'url' | 'embed' | 'video' | 'image';

export const URL_FORMS: Record<UrlForm, { label: string; icon: string; tip: string }> = {
	url: { label: 'URL', icon: 'lucide:link', tip: 'Keep it as a link in the text' },
	embed: { label: 'Embed', icon: 'lucide:square-play', tip: 'Play it here, in the page' },
	video: { label: 'Video', icon: 'lucide:film', tip: 'Show the video in the page' },
	image: { label: 'Image', icon: 'lucide:image', tip: 'Show the image in the page' },
};

/** The open menu: the address, what it is now and where, and what it can be. */
export interface UrlPaste {
	href: string;
	/** The text the link shows (the address as pasted). */
	label: string;
	/** What it is now. */
	form: UrlForm;
	/** Where it is: the link text's start, or the block's position. */
	at: number;
	/** What it can be, in the menu's order; the current form among them. */
	forms: UrlForm[];
	/** The highlighted row. */
	index: number;
}

export const urlPasteKey = new PluginKey<UrlPaste | null>('url-paste');

/** The block an address can be (Embed, Video, Image), or null when it can only be a link. */
export function blockFormOf(href: string): Exclude<UrlForm, 'url'> | null {
	return embedUrl(href) ? 'embed' : isClipUrl(href) ? 'video' : isPictureUrl(href) ? 'image' : null;
}

/** The forms the menu offers for an address: URL, then its block form; empty when there's no choice. */
export const urlForms = (href: string): UrlForm[] => {
	const block = blockFormOf(href);
	return block ? ['url', block] : [];
};

/** The open menu, or null. */
export const urlPasteOf = (state: EditorState): UrlPaste | null => urlPasteKey.getState(state) ?? null;

/** Opens the menu for an address just pasted (its link text at `at`, or its block at `at`). */
export function openUrlPaste(tr: Transaction, href: string, label: string, form: UrlForm, at: number): Transaction {
	const forms = urlForms(href);
	if (!forms.length) return tr;
	return tr.setMeta(urlPasteKey, { href, label, form, at, forms, index: forms.indexOf(form) } satisfies UrlPaste);
}

const close = (view: EditorView) => urlPasteOf(view.state) && view.dispatch(view.state.tr.setMeta(urlPasteKey, null));

/** The block an address makes. */
function blockFor(state: EditorState, form: Exclude<UrlForm, 'url'>, href: string): PMNode | null {
	const { nodes } = state.schema;
	if (form === 'embed') return nodes.embed?.create({ href }) ?? null;
	if (form === 'video') return nodes.video?.create({ src: href }) ?? null;
	return nodes.image?.create({ src: href }) ?? null;
}

/** The link as a block: in place of its line when the link is all the line has, else after the line's block. */
function toBlock(state: EditorState, open: UrlPaste, block: PMNode): Transaction | null {
	const tr = state.tr;
	const end = open.at + open.label.length;
	const $at = state.doc.resolve(open.at);
	if ($at.depth < 1) return null;
	const line = $at.parent;
	const alone = line.type === state.schema.nodes.paragraph && line.textContent.trim() === open.label.trim() && line.childCount === 1;
	let pos: number;
	// The line is a block of its container (the page, a quote): the block goes there.
	const c = containerAt($at);
	if (alone && $at.depth === c.depth + 1) {
		pos = $at.before();
		tr.replaceWith(pos, $at.after(), block);
	} else {
		tr.delete(open.at, end);
		pos = tr.mapping.map(afterBlock($at));
		tr.insert(pos, block);
	}
	// A line to type on after a block at the end of its container, as a pasted block gets (model/insert.ts).
	const after = pos + block.nodeSize;
	if (after >= tr.mapping.map(c.start + c.node.content.size)) tr.insert(after, state.schema.nodes.paragraph.create());
	tr.setSelection(Selection.near(tr.doc.resolve(after), 1));
	return tr;
}

/** The block as a link, in a line of its own. */
function toLink(state: EditorState, open: UrlPaste): Transaction | null {
	const node = state.doc.nodeAt(open.at);
	const { link, paragraph } = { link: state.schema.marks.link, paragraph: state.schema.nodes.paragraph };
	if (!node || node.isText || !link || !paragraph) return null;
	const tr = state.tr.replaceWith(open.at, open.at + node.nodeSize, paragraph.create(null, state.schema.text(open.label, [link.create({ href: open.href })])));
	tr.setSelection(TextSelection.create(tr.doc, open.at + 1 + open.label.length));
	return tr;
}

/** Turns the pasted address into `form` and closes the menu. False when the menu isn't open. */
export function pickUrlForm(view: EditorView, form: UrlForm): boolean {
	const open = urlPasteOf(view.state);
	if (!open) return false;
	let tr: Transaction | null = null;
	if (form !== open.form) {
		if (form === 'url') tr = toLink(view.state, open);
		else {
			const block = blockFor(view.state, form, open.href);
			tr = block && (open.form === 'url' ? toBlock(view.state, open, block) : view.state.tr.replaceWith(open.at, open.at + (view.state.doc.nodeAt(open.at)?.nodeSize ?? 0), block));
		}
	}
	// Its own undo step, never joined to the paste's.
	view.dispatch((tr ? closeHistory(tr) : view.state.tr).setMeta(urlPasteKey, null).scrollIntoView());
	view.focus();
	return true;
}

/** Moves the menu's highlight to a row. */
export function highlightUrlForm(view: EditorView, index: number) {
	const open = urlPasteOf(view.state);
	if (open && index !== open.index) view.dispatch(view.state.tr.setMeta(urlPasteKey, { ...open, index }));
}

/** Keys that don't close the menu on their own. */
const MODIFIERS = new Set(['Shift', 'Meta', 'Control', 'Alt', 'CapsLock']);

export const urlPastePlugin = () =>
	new Plugin<UrlPaste | null>({
		key: urlPasteKey,
		state: {
			init: () => null,
			apply(tr, value) {
				const meta = tr.getMeta(urlPasteKey) as UrlPaste | null | undefined;
				if (meta !== undefined) return meta;
				// A plugin's follow-up to a change (block ids, the normalizer) keeps it, mapped.
				if (value && tr.getMeta('appendedTransaction')) return tr.docChanged ? { ...value, at: tr.mapping.map(value.at, value.form === 'url' ? -1 : 1) } : value;
				// Anything else that changes the page or moves the caret closes it.
				return value && (tr.docChanged || tr.selectionSet) ? null : value;
			},
		},
		view(view) {
			// The editor losing focus (a click elsewhere) closes it; a press on its rows keeps focus.
			const blur = () => setTimeout(() => !view.isDestroyed && !view.hasFocus() && close(view));
			view.dom.addEventListener('blur', blur);
			return { destroy: () => view.dom.removeEventListener('blur', blur) };
		},
		props: {
			handleKeyDown(view, event) {
				const open = urlPasteOf(view.state);
				if (!open || MODIFIERS.has(event.key) || event.isComposing) return false;
				if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
					highlightUrlForm(view, (open.index + (event.key === 'ArrowDown' ? 1 : open.forms.length - 1)) % open.forms.length);
					return true;
				}
				if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) return pickUrlForm(view, open.forms[open.index]);
				close(view);
				return event.key === 'Escape';
			},
		},
	});
