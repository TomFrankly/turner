/**
 * The app's own media chooser (`services.uploads.choose`): a media library, a stock picker, a
 * desktop folder. The `/` menu's Image and Video rows and PageEditor's `pick()` ask it first and
 * put what it hands back where the caret is; without one they open the file picker. What it hands
 * back is already kept, so nothing is uploaded. The place is held while the chooser is open: what's
 * chosen lands where it was asked for, wherever the caret has gone.
 *
 * Made for an app's media library.
 */
import type { EditorView } from 'prosemirror-view';
import { servicesOf } from '../../core/runtime';
import { afterBlock } from '../../model/blocks';
import { holdPlace } from './upload';
import type { ChosenMedia, MediaKind } from '../../core/services';

/** Whether this editor's app has its own chooser. */
export const hasChooser = (view: EditorView): boolean => !!servicesOf(view.state).uploads.choose;

/**
 * Asks the app's chooser for a picture or a clip and puts it where the caret is (an empty line
 * gives way to it). Resolves to whether one was put in: false when the person cancelled, or the
 * app has no chooser.
 */
export async function chooseMedia(view: EditorView, kind: MediaKind, onerror?: (message: string) => void): Promise<boolean> {
	const choose = servicesOf(view.state).uploads.choose;
	if (!choose) return false;
	const place = holdPlace(view, view.state.selection.from);
	let chosen: string | ChosenMedia | null;
	try {
		chosen = await choose(kind);
	} catch (e) {
		place();
		onerror?.((e as Error).message);
		return false;
	}
	const at = place();
	if (!chosen || view.isDestroyed) return false;
	const { src, alt } = typeof chosen === 'string' ? { src: chosen, alt: '' } : chosen;
	if (!src) return false;
	if (at === null) {
		onerror?.('The page it was chosen for was closed, so it isn’t on the page.');
		return false;
	}
	insertChosen(view, at, kind, src, alt ?? '');
	return true;
}

function insertChosen(view: EditorView, at: number, kind: MediaKind, src: string, alt: string) {
	const { state } = view;
	const { nodes } = state.schema;
	const node = kind === 'video' ? nodes.video.create({ src, alt }) : nodes.image.create({ src, alt });
	const $from = state.doc.resolve(at);
	const block = $from.depth ? $from.node($from.depth) : null;
	const emptyLine = !!block && block.isTextblock && block.content.size === 0 && !block.type.spec.code && $from.depth === 1;
	const from = emptyLine ? $from.before() : afterBlock($from);
	const to = emptyLine ? $from.after() : from;
	const atEnd = to >= state.doc.content.size;
	// A line to type on stays under a picture or a clip at the end, as with an uploaded file.
	view.dispatch(state.tr.replaceWith(from, to, atEnd ? [node, nodes.paragraph.create()] : [node]).scrollIntoView());
}
