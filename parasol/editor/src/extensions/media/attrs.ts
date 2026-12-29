/**
 * Storing a picture's width, caption, alt text and link, a video page's caption, and a picture's
 * Duplicate and Delete (width.ts has the sums):
 *
 * - A resize is one undo step ("Resize picture").
 * - A caption typed in one go is one undo step: its first change starts the step ("Caption") and
 *   the rest join it.
 * - Delete from a picture's bar or right-click menu also moves its file to the app's trash, when
 *   the app can (`MediaPaths.trash`); Backspace and the Delete key never do.
 *
 * The undo steps use the history extension's metas.
 */
import { NodeSelection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { keptHref } from '../../markdown/syntax';
import { atomic, joinStep } from '../history';
import type { Node } from 'prosemirror-model';
import type { MediaPaths } from '../../core/services';
import { withPixelWidth } from './align';
import { canTrash } from './paths';

/** Sets attributes on the picture (or, with `type`, the block of that type) at `pos`, if it is still one. */
function setAttrs(view: EditorView, pos: number, attrs: Record<string, unknown>, step: (tr: Transaction) => void, type = 'image'): boolean {
	const node = view.state.doc.nodeAt(pos);
	if (!node || node.type.name !== type) return false;
	if (Object.entries(attrs).every(([k, v]) => node.attrs[k] === v)) return false;
	const tr = view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, ...attrs });
	step(tr);
	view.dispatch(tr);
	return true;
}

/** Stores the picture's width (one undo step). */
export const setPictureWidth = (view: EditorView, pos: number, width: number | null): boolean =>
	setAttrs(view, pos, { width }, (tr) => atomic(tr, 'Resize picture'));

/**
 * Stores a width in pixels in the picture's attribute block (one undo step, "Resize picture"): a
 * picture sized in pixels (`{width=300}`) stays in pixels, its height scaled with it.
 */
export function setPicturePixels(view: EditorView, pos: number, px: number): boolean {
	const node = view.state.doc.nodeAt(pos);
	if (!node || node.type.name !== 'image') return false;
	return setAttrs(view, pos, { width: null, attributes: withPixelWidth(node.attrs.attributes, px) }, (tr) => atomic(tr, 'Resize picture'));
}

/** Stores the picture's caption; `join` adds it to the step the caption's first change started. */
export const setPictureCaption = (view: EditorView, pos: number, caption: string | null, join: boolean): boolean =>
	setAttrs(view, pos, { caption }, (tr) => (join ? joinStep(tr) : atomic(tr, 'Caption')));

/** Stores the picture's alt text (one undo step, "Alt text"); '' takes it away. */
export const setPictureAlt = (view: EditorView, pos: number, alt: string): boolean =>
	setAttrs(view, pos, { alt: alt.replace(/\s+/g, ' ').trim() }, (tr) => atomic(tr, 'Alt text'));

/**
 * Stores the address a click on the picture opens (one undo step, "Link"); null or '' takes it
 * away (one step, "Remove link"). An address the Markdown wouldn't keep (`javascript:` and other
 * schemes but http and mailto) is refused: false, and nothing changes.
 */
export function setPictureLink(view: EditorView, pos: number, link: string | null): boolean {
	const raw = link?.trim() || null;
	const kept = raw && keptHref(raw);
	if (raw && !kept) return false;
	return setAttrs(view, pos, { link: kept }, (tr) => atomic(tr, kept ? 'Link' : 'Remove link'));
}

/**
 * Stores a video page's caption, the text under its player, kept as its title (`![video](href
 * "caption")`) as a picture's caption is; `join` adds it to the step the caption's first change started.
 */
export const setEmbedCaption = (view: EditorView, pos: number, caption: string | null, join: boolean): boolean =>
	setAttrs(view, pos, { title: caption }, (tr) => (join ? joinStep(tr) : atomic(tr, 'Caption')), 'embed');

/** Puts a copy of the block at `pos` right after it, the copy selected (one undo step, "Duplicate"). */
export function duplicateBlock(view: EditorView, pos: number): boolean {
	const node = view.state.doc.nodeAt(pos);
	if (!node) return false;
	const at = pos + node.nodeSize;
	const tr = view.state.tr.insert(at, node.copy(node.content));
	tr.setSelection(NodeSelection.create(tr.doc, at)).scrollIntoView();
	atomic(tr, 'Duplicate');
	view.dispatch(tr);
	view.focus();
	return true;
}

/** Takes the block at `pos` out of the page (one undo step, `label`). */
export function removeBlock(view: EditorView, pos: number, label = 'Delete'): boolean {
	const node = view.state.doc.nodeAt(pos);
	if (!node) return false;
	const tr = view.state.tr.delete(pos, pos + node.nodeSize).scrollIntoView();
	atomic(tr, label);
	view.dispatch(tr);
	view.focus();
	return true;
}

/** Where pictures showing `src` are, in page order. */
function picturesOf(doc: Node, src: string): number[] {
	const found: number[] = [];
	doc.descendants((n, pos) => {
		if ((n.type.name === 'image' || n.type.name === 'inline_image') && n.attrs.src === src) found.push(pos);
	});
	return found;
}

/**
 * Delete on the picture at `pos`, from its bar or its right-click menu: one undo step, "Delete".
 * Its file goes to the app's trash first when the app can move it (`canTrash`) and no other
 * picture on the page shows it (a duplicate keeps it). When the file couldn't be moved the
 * picture stays: false. The page may change while the file moves; the picture taken out is then
 * the one showing that file nearest to where it was.
 */
export async function deletePicture(view: EditorView, pos: number, paths: MediaPaths): Promise<boolean> {
	const node = view.state.doc.nodeAt(pos);
	if (!node || node.type.name !== 'image' || !view.editable) return false;
	const src = String(node.attrs.src ?? '');
	if (!canTrash(src, paths) || picturesOf(view.state.doc, src).length > 1) return removeBlock(view, pos, 'Delete');
	const moved = await paths.trash!(src).catch(() => false);
	if (!moved || view.isDestroyed) return false;
	const at = picturesOf(view.state.doc, src)
		.filter((p) => view.state.doc.nodeAt(p)?.type.name === 'image')
		.sort((a, b) => Math.abs(a - pos) - Math.abs(b - pos))[0];
	return at === undefined ? false : removeBlock(view, at, 'Delete');
}
