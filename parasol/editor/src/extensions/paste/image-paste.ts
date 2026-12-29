/**
 * Pictures in pasted HTML, and text files dropped in.
 *
 * - Emoji pictures (Slack's, GitHub's) paste as their emoji, and other small icons (avatars) are
 *   left out: the schema reads every <img> as a picture block, so a chat message would otherwise
 *   come in as a column of tiny pictures.
 * - HTML that is only pictures (a browser's Copy Image without a file, a picture copied from a
 *   page) pastes as picture blocks. A picture held in the HTML itself (a data address) becomes a
 *   file and goes through the editor's own upload (the media extension's `insertFiles`, which the app points at
 *   its own storage with setUploader), the same way a pasted screenshot does; a web address is kept as it is.
 * - A dropped Markdown or text file comes in as blocks.
 *
 * Files go to media.ts (`insertFiles`, through the app's uploader, setUploader), which already
 * takes pasted and dropped pictures and clips, so this plugin only does what media.ts doesn't.
 * Mixed HTML whose pictures only their own app can read (a `file:` or data address) comes in without
 * them, and the editor says so.
 *
 * Moved here from imagePaste.ts in the restructure. A picture copied from the editor
 * pastes back as the path it stored (`data-src`), not its data or its PNG.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { NodeSelection, Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { PasteHandler } from '../../core/extension';
import { servicesOf } from '../../core/runtime';
import { markdownToNodes } from '../../markdown/parse';
import { afterBlock } from '../../model/blocks';
import { holdPlace, insertFiles, mediaPath } from '../media';
import { fittedPasteTransaction, pasteFitted } from './fit';

/** Emoji and icons are drawn at text size. Larger pictures are content. */
const INLINE_IMAGE_MAX = 48;
/** An emoji's alt: a :shortcode:, a keycap such as 1️⃣, or emoji characters. */
const EMOJI_ALT = /^(:[\w+-]+:|(?:[0-9#*]️?⃣|[\p{Extended_Pictographic}\p{Regional_Indicator}‍️\u{1f3fb}-\u{1f3ff}\s])+)$/u;
const TEXT_FILE = /\.(md|markdown|txt)$/i;

/** Pasted HTML in a document of its own, so its pictures don't load and its handlers don't run. */
function parseHtml(html: string): HTMLElement {
	const doc = document.implementation.createHTMLDocument('');
	doc.body.innerHTML = html;
	return doc.body;
}

const emojiText = (img: HTMLImageElement) => img.getAttribute('alt')?.trim() || img.getAttribute('data-stringify-emoji')?.trim() || '';
/** Slack and GitHub mark their emoji pictures. */
const isMarkedEmoji = (img: HTMLImageElement) => /\bemoji\b/i.test(img.className) || img.hasAttribute('data-stringify-emoji');
const isEmojiPicture = (img: HTMLImageElement) => isMarkedEmoji(img) || EMOJI_ALT.test(emojiText(img));

function isInlinePicture(img: HTMLImageElement): boolean {
	if (isMarkedEmoji(img)) return true;
	const sizes = [img.getAttribute('width'), img.getAttribute('height')].map((v) => parseInt(v ?? '', 10)).filter(Number.isFinite);
	return sizes.length > 0 && sizes.every((v) => v <= INLINE_IMAGE_MAX);
}

/** Emoji become their alt text and other small icons go. Returns how many pictures are left. */
function inlinePicturesAsText(holder: HTMLElement): number {
	let pictures = 0;
	for (const img of holder.querySelectorAll('img')) {
		if (!isInlinePicture(img)) pictures++;
		else if (isEmojiPicture(img)) img.replaceWith(emojiText(img));
		else img.remove();
	}
	return pictures;
}

/** HTML for the editor's own paste, with emoji as their text and small icons left out (for `transformPastedHTML`). */
export function pastedHtmlWithEmojiText(html: string): string {
	if (!/<img\b/i.test(html)) return html;
	const holder = parseHtml(html);
	if (![...holder.querySelectorAll('img')].some(isInlinePicture)) return html;
	inlinePicturesAsText(holder);
	return holder.innerHTML;
}

/** True when the HTML is only pictures, with no text a reader would keep. */
export function htmlIsOnlyImages(html: string): boolean {
	if (!html) return false;
	const holder = parseHtml(html);
	// A web picture inside a link is read as HTML, where it keeps its link (the inline picture).
	if ([...holder.querySelectorAll('a[href] img')].some((img) => /^https?:/i.test(img.getAttribute('src')?.trim() ?? ''))) return false;
	return inlinePicturesAsText(holder) > 0 && !holder.textContent?.trim();
}

/** The pictures of HTML that is only pictures (not emoji). */
const pictureImgs = (html: string) => (htmlIsOnlyImages(html) ? [...parseHtml(html).querySelectorAll('img')].filter((img) => !isInlinePicture(img)) : []);

/** A stored path from the editor's own copy (`data-src`, clipboard html.ts): a web address or a path with no scheme. */
const storedPath = (img: Element) => {
	const src = img.getAttribute('data-src')?.trim() ?? '';
	return src && !/^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('//') ? src : '';
};

/** Whether the pictures are the editor's own copy, each with the path it stored (so its PNG copy isn't uploaded again). */
export const htmlIsOwnPictures = (html: string): boolean => {
	const imgs = pictureImgs(html);
	return imgs.length > 0 && imgs.every((img) => !!storedPath(img));
};

/** The web or data addresses of the pictures in HTML that is only pictures; a picture of our own, its stored path. */
export const htmlImageSources = (html: string): string[] => pictureSources(html).map((p) => p.src);

/** How many pictures beside text have an address only their own app can read (Word's `file:`, data in a page): the schema leaves them out. */
export function unreadablePictures(html: string): number {
	if (!/<img\b/i.test(html) || htmlIsOnlyImages(html)) return 0;
	return [...parseHtml(html).querySelectorAll('img')].filter((img) => !isInlinePicture(img) && !storedPath(img) && /^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(img.getAttribute('src')?.trim() ?? '')).length;
}

/** Each picture's address (as above) and alt text. */
function pictureSources(html: string): { src: string; alt: string }[] {
	return pictureImgs(html)
		.map((img) => ({ src: storedPath(img) || (img.getAttribute('src')?.trim() ?? ''), alt: img.getAttribute('alt')?.trim() ?? '' }))
		.filter(({ src }) => /^(https?:|data:image\/)/i.test(src) || (!!src && !/^[a-z][a-z0-9+.-]*:/i.test(src)));
}

/** A picture held in a data address, as a file the uploader can take. */
export function dataUrlFile(src: string, index: number): File | null {
	const m = /^data:(image\/[\w.+-]+)(;base64)?,(.*)$/is.exec(src);
	if (!m) return null;
	try {
		const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
		const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
		const ext = m[1].split('/')[1].replace('jpeg', 'jpg').replace(/\+.*$/, '');
		return new File([bytes], `pasted-${index + 1}.${ext}`, { type: m[1] });
	} catch {
		return null;
	}
}

/** Pastes picture-only HTML: web pictures as blocks, data pictures through the uploader. */
function pasteImageSources(view: EditorView, sources: { src: string; alt: string }[], onerror: (message: string) => void) {
	const web: PMNode[] = [];
	const files: File[] = [];
	sources.forEach(({ src, alt }, i) => {
		if (src.startsWith('data:')) {
			const file = dataUrlFile(src, i);
			if (file) files.push(file);
		} else {
			const kept = /^https?:/i.test(src) ? mediaPath(src, servicesOf(view.state).mediaPaths) : src;
			if (kept) web.push(view.state.schema.nodes.image.create({ src: kept, alt }));
		}
	});
	if (web.length) pastePictures(view, web);
	if (files.length) insertFiles(view, files, null, onerror);
}

/**
 * Pictures land as a paste would, but a selected block stays: they go after it, and the last one
 * is selected, so a second paste lands under the first.
 */
export function pastePictures(view: EditorView, nodes: PMNode[]): boolean {
	const { selection } = view.state;
	const tr = selection instanceof NodeSelection && selection.node.isBlock ? view.state.tr.insert(selection.to, nodes).scrollIntoView() : fittedPasteTransaction(view.state, nodes);
	if (!tr) return false;
	const last = nodes[nodes.length - 1];
	let found = -1;
	tr.doc.descendants((node, pos) => {
		if (found < 0 && node === last) found = pos;
		return found < 0;
	});
	if (found >= 0) tr.setSelection(NodeSelection.create(tr.doc, found));
	view.dispatch(tr);
	return true;
}

async function dropTextFiles(view: EditorView, files: File[], pos: number | null, onerror: (message: string) => void) {
	// Dropped here, it lands here, whatever is typed while the files are read.
	const place = pos === null ? null : holdPlace(view, pos);
	const nodes: PMNode[] = [];
	let at: number | null;
	try {
		for (const file of files) nodes.push(...(markdownToNodes(await file.text(), view.state.schema) ?? []));
	} finally {
		at = place?.() ?? null;
	}
	if (!nodes.length || view.isDestroyed) return;
	if (place && at === null) return onerror('The page it was dropped on was closed, so the file isn’t on the page.');
	if (at !== null) {
		const $at = view.state.doc.resolve(at);
		const pos = afterBlock($at);
		view.dispatch(view.state.tr.insert(pos, nodes).scrollIntoView());
	} else pasteFitted(view, nodes);
}

const pasteImages = (onerror: (message: string) => void): Pick<PasteHandler, 'transformPastedHTML' | 'handlePaste' | 'handleDrop'> => ({
	transformPastedHTML: pastedHtmlWithEmojiText,
	handlePaste(view, event) {
		const data = event.clipboardData;
		if (!data || view.state.selection.$from.parent.type.spec.code) return false;
		const html = data.getData('text/html');
		const left = unreadablePictures(html);
		if (left) onerror(left === 1 ? 'An image couldn’t be pasted. Copy it on its own to add it.' : `${left} images couldn’t be pasted. Copy each on its own to add it.`);
		// Files are the media extension's, except the PNG beside a picture copied from the editor.
		if (data.files.length && !htmlIsOwnPictures(html)) return false;
		const sources = pictureSources(html);
		if (!sources.length) return false;
		event.preventDefault();
		pasteImageSources(view, sources, onerror);
		return true;
	},
	handleDrop(view, event, _slice, moved) {
		if (moved || !event.dataTransfer) return false;
		const files = [...event.dataTransfer.files];
		if (!files.length || !files.every((f) => TEXT_FILE.test(f.name) || f.type === 'text/markdown' || f.type === 'text/plain')) return false;
		event.preventDefault();
		const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
		dropTextFiles(view, files, hit?.pos ?? null, onerror).catch(() => onerror('Couldn’t read the dropped file'));
		return true;
	},
});

/** Before the media extension's handler: emoji in pasted HTML, picture-only HTML, and dropped text files. `onerror` hears about a picture that couldn't be kept. */
export const imagePaste = (onerror: (message: string) => void): PasteHandler => ({ name: 'image', priority: 950, ...pasteImages(onerror) });

/** The handler as a plugin of its own (the old imagePaste.ts export). */
export const buildImagePastePlugin = (onerror: (message: string) => void): Plugin => new Plugin({ props: pasteImages(onerror) });
