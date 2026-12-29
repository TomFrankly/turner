/**
 * Showing a file safely: the one way untrusted bytes (an attachment, a file in a folder, a
 * picture an app keeps) become something the page shows: a blob URL for a picture, a player, the
 * PDF viewer, a text preview, or a tab of its own.
 *
 * A blob URL takes the page's origin. So a file the browser would run as a page (HTML, XHTML,
 * XML, or an SVG opened on its own) would run with the app's full access: its storage, its
 * cookies, its open folders. Nothing here trusts the file's name or the type it came with:
 *
 * 1. The real type is read from the bytes (`sniffType`).
 * 2. The file shows as that type only if the browser draws it without running it: a raster
 *    picture, a PDF, audio, video, or text. An SVG is cleaned with DOMPurify first, so even
 *    opened on its own it runs nothing.
 * 3. The blob handed back is always retyped to one of `INERT_TYPES`. Text of any sort (an HTML
 *    page or a script included) is `text/plain;charset=utf-8`, so it shows as its source.
 *    Anything else (office files, archives, programs, unknown bytes) is
 *    `application/octet-stream`, which a browser downloads rather than opens.
 *
 * Make every object URL of a user's file from `showFile(…).blob`, never from the file itself.
 * DOMPurify is fetched with the first SVG shown, so a page that never shows one never loads it.
 */
import { INERT_TYPES, type InertType } from './headers';
import { bytesOf, textOf } from './read';
import { looksLikeSvg, SNIFF_BYTES, sniffType } from './sniff';

export { INERT_TYPES, type InertType } from './headers';

/** How a file shows. `file`: it doesn't; it can only be downloaded. */
export type ShowAs = 'image' | 'svg' | 'pdf' | 'audio' | 'video' | 'text' | 'file';

export type Shown = {
	/** How it shows, from its bytes. */
	as: ShowAs;
	/** The bytes to show, typed (`blob.type`) so the browser draws them and runs nothing. */
	blob: Blob;
};

const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/x-icon']);
const AUDIO = new Set(['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/mp4']);
const VIDEO = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
/** Extensions that say a WebM or MP4 file is sound only. */
const AUDIO_EXT = new Set(['weba', 'opus', 'oga', 'ogg', 'm4a', 'm4b']);
/** Extensions that say an Ogg file is a video. */
const VIDEO_EXT = new Set(['ogv']);

const BINARY: InertType = 'application/octet-stream';
const TEXT: InertType = 'text/plain;charset=utf-8';

const extOf = (name: string) => {
	const base = name.split(/[\\/]/).pop() ?? '';
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/** The same bytes, typed `type` (a blob is a view of the bytes, not a copy). */
const retype = (raw: Blob, type: InertType): Blob => (raw.type === type ? raw : new Blob([raw], { type }));
const shown = (as: ShowAs, raw: Blob, type: InertType): Shown => ({ as, blob: retype(raw, type) });

/**
 * How `raw` (a file named `name`) shows, and its bytes typed for that. The name only tells
 * apart what the bytes can't (an `.m4a` that is an MP4 inside, an `.ogv` that is an Ogg); it
 * never makes a file show as something its bytes aren't. Never throws for what the file holds:
 * bytes it can't vouch for show as `file`.
 */
export async function showFile(raw: Blob, name: string = raw instanceof File ? raw.name : ''): Promise<Shown> {
	if (raw.size === 0) return shown('file', raw, BINARY);
	let type: string | null;
	try {
		type = sniffType(await bytesOf(raw.slice(0, SNIFF_BYTES)));
	} catch {
		return shown('file', raw, BINARY);
	}
	const ext = extOf(name);
	// An SVG can open with a long comment or doctype: look at all of it.
	if ((type === 'text/plain' || type === null) && ext === 'svg' && raw.size > SNIFF_BYTES) {
		try {
			if (looksLikeSvg(await textOf(raw))) type = 'image/svg+xml';
		} catch {
			return shown('file', raw, BINARY);
		}
	}

	if (type && PICTURES.has(type)) return shown('image', raw, type as InertType);
	if (type === 'image/svg+xml') {
		let clean: string | null = null;
		try {
			const { sanitizeSvg } = await import('./svg');
			clean = sanitizeSvg(await textOf(raw));
		} catch {
			// No DOM to clean it in (a Worker): it can't be vouched for.
			clean = null;
		}
		return clean ? { as: 'svg', blob: new Blob([clean], { type: 'image/svg+xml' }) } : shown('file', raw, BINARY);
	}
	if (type === 'application/pdf') return shown('pdf', raw, 'application/pdf');
	if (type === 'audio/ogg' && VIDEO_EXT.has(ext)) return shown('video', raw, 'video/ogg');
	if (type && AUDIO.has(type)) return shown('audio', raw, type as InertType);
	if (type === 'video/webm' && AUDIO_EXT.has(ext)) return shown('audio', raw, 'audio/webm');
	if (type === 'video/mp4' && AUDIO_EXT.has(ext)) return shown('audio', raw, 'audio/mp4');
	if (type && VIDEO.has(type)) return shown('video', raw, type as InertType);
	// Text of any sort (a CSV, a log, an HTML page's source) shows as text, never as a page.
	if (type === 'text/plain' || type === 'application/json') return shown('text', raw, TEXT);
	return shown('file', raw, BINARY);
}

/** Whether a file shown this way can open in a browser tab of its own (anything but `file`). */
export const opensInTab = (as: ShowAs): boolean => as !== 'file';

/** The most of a text file `textPreview` shows by default: 256 KB. */
export const TEXT_PREVIEW_BYTES = 256 * 1024;

/**
 * A text file's preview: its first `max` bytes, cut at the end of a line when there's more, and
 * whether there is more.
 */
export async function textPreview(blob: Blob, max: number = TEXT_PREVIEW_BYTES): Promise<{ text: string; more: boolean }> {
	const more = blob.size > max;
	let text = new TextDecoder('utf-8').decode(await bytesOf(blob.slice(0, max)));
	if (!more) return { text, more };
	// A cut inside a character leaves a replacement mark: drop it. Then end at a line, if there is one.
	text = text.replace(/�+$/, '');
	const line = text.lastIndexOf('\n');
	return { text: line > 0 ? text.slice(0, line + 1) : text, more };
}
