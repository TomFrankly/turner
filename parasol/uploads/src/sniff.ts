/**
 * A file's real type, read from its first bytes. The name and the type the browser reports are
 * only claims (a renamed `.exe` says `image/png` just as easily), so uploads trust this instead.
 */

/** A type this module can tell from the bytes, as a MIME type. */
export type SniffedType =
	| 'image/png'
	| 'image/jpeg'
	| 'image/gif'
	| 'image/webp'
	| 'image/avif'
	| 'image/heic'
	| 'image/bmp'
	| 'image/x-icon'
	| 'image/tiff'
	| 'image/svg+xml'
	| 'image/vnd.adobe.photoshop'
	| 'application/pdf'
	| 'application/zip'
	| 'application/gzip'
	| 'video/mp4'
	| 'video/quicktime'
	| 'video/webm'
	| 'audio/mpeg'
	| 'audio/wav'
	| 'audio/ogg'
	| 'audio/flac'
	| 'audio/mp4'
	| 'font/woff'
	| 'font/woff2'
	| 'font/ttf'
	| 'font/otf'
	| 'application/json'
	| 'text/plain';

/** How many bytes `sniffType` looks at. Read at least this many (more for SVG, see below). */
export const SNIFF_BYTES = 4096;

const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const starts = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** The MIME type the bytes really are, or null when they're none of the types above. */
export function sniffType(bytes: Uint8Array): SniffedType | null {
	const b = bytes;
	if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
	if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
	if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif';
	if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF') {
		const form = ascii(b, 8, 4);
		if (form === 'WEBP') return 'image/webp';
		if (form === 'WAVE') return 'audio/wav';
		return null;
	}
	if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') return ftyp(ascii(b, 8, 4), ascii(b, 16, Math.max(0, Math.min(b.length, u32(b, 0)) - 16)));
	if (starts(b, [0x42, 0x4d]) && b.length >= 26 && b[14] >= 12) return 'image/bmp';
	if (starts(b, [0, 0, 1, 0]) && b.length >= 6 && b[4] + b[5] > 0) return 'image/x-icon';
	if (starts(b, [0x49, 0x49, 0x2a, 0x00]) || starts(b, [0x4d, 0x4d, 0x00, 0x2a])) return 'image/tiff';
	if (b.length >= 6 && ascii(b, 0, 4) === '8BPS' && (b[5] === 1 || b[5] === 2)) return 'image/vnd.adobe.photoshop';
	if (b.length >= 5 && ascii(b, 0, 5) === '%PDF-') return 'application/pdf';
	if (starts(b, [0x50, 0x4b, 0x03, 0x04]) || starts(b, [0x50, 0x4b, 0x05, 0x06])) return 'application/zip';
	if (starts(b, [0x1f, 0x8b, 0x08])) return 'application/gzip';
	if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
	if (b.length >= 4 && ascii(b, 0, 4) === 'OggS') return 'audio/ogg';
	if (b.length >= 4 && ascii(b, 0, 4) === 'fLaC') return 'audio/flac';
	// FF FE isn't a recording: it opens text in UTF-16.
	if ((b.length >= 3 && ascii(b, 0, 3) === 'ID3') || (b.length >= 2 && b[0] === 0xff && b[1] !== 0xfe && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return 'audio/mpeg';
	if (b.length >= 4 && ascii(b, 0, 4) === 'wOFF') return 'font/woff';
	if (b.length >= 4 && ascii(b, 0, 4) === 'wOF2') return 'font/woff2';
	if (b.length >= 4 && ascii(b, 0, 4) === 'OTTO') return 'font/otf';
	if (starts(b, [0, 1, 0, 0, 0])) return 'font/ttf';
	return sniffText(b);
}

/** The ISO media brands (`ftyp` box) worth telling apart. A picture's can be one any picture may have; the others it goes by then say which it is. */
function ftyp(brand: string, others: string): SniffedType | null {
	if (brand === 'avif' || brand === 'avis' || (/^m[is]f1$/.test(brand) && /^(.{4})*avi[fs]/s.test(others))) return 'image/avif';
	if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
	if (brand === 'qt  ') return 'video/quicktime';
	if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
	if (/^(isom|iso\d|mp4\d|mp41|mp42|avc1|dash|M4V |M4VP|f4v |3gp\d|3g2\w|MSNV|NDAS)$/.test(brand)) return 'video/mp4';
	return null;
}

// ignoreBOM spelled out: Cloudflare Workers' types require it, and this file runs in a Worker.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const BOM = [0xef, 0xbb, 0xbf];

/**
 * Text: valid UTF-8 with no NUL or other control bytes (tabs and line ends aside). Text that
 * is an SVG document or JSON says so; anything else is plain text, and the kind's extensions
 * say what sort (Markdown, CSV, …).
 */
function sniffText(b: Uint8Array): SniffedType | null {
	if (b.length === 0) return null;
	let body = starts(b, BOM) ? b.subarray(3) : b;
	// A cut can land inside a multi-byte character: drop up to three trailing bytes of one.
	let text: string | null = null;
	for (let cut = 0; cut < 4 && text === null && body.length - cut > 0; cut++) {
		try {
			text = UTF8.decode(cut ? body.subarray(0, body.length - cut) : body);
		} catch {
			if (b.length < SNIFF_BYTES) break;
		}
	}
	if (text === null) return null;
	// eslint-disable-next-line no-control-regex
	if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) return null;
	if (looksLikeSvg(text)) return 'image/svg+xml';
	const t = text.trimStart();
	if (t.startsWith('{') || t.startsWith('[')) return 'application/json';
	return 'text/plain';
}

/** An SVG document: after any XML declaration, comments and doctype, the first element is `<svg`. */
export function looksLikeSvg(text: string): boolean {
	const rest = text.replace(/^﻿/, '').replace(/^(\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>)*/i, '');
	return /^<svg[\s>/]/i.test(rest);
}

/** The usual extension for each type, for a file's cleaned-up name. */
export const EXTENSION: Record<SniffedType, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp',
	'image/avif': 'avif',
	'image/heic': 'heic',
	'image/bmp': 'bmp',
	'image/x-icon': 'ico',
	'image/tiff': 'tiff',
	'image/svg+xml': 'svg',
	'image/vnd.adobe.photoshop': 'psd',
	'application/pdf': 'pdf',
	'application/zip': 'zip',
	'application/gzip': 'gz',
	'video/mp4': 'mp4',
	'video/quicktime': 'mov',
	'video/webm': 'webm',
	'audio/mpeg': 'mp3',
	'audio/wav': 'wav',
	'audio/ogg': 'ogg',
	'audio/flac': 'flac',
	'audio/mp4': 'm4a',
	'font/woff': 'woff',
	'font/woff2': 'woff2',
	'font/ttf': 'ttf',
	'font/otf': 'otf',
	'application/json': 'json',
	'text/plain': 'txt'
};

/**
 * Other names a type's files go by, beside its usual extension: a recording's `.m4a` is an MP4
 * inside, an `.opus` an Ogg, a `.mkv` reads as WebM. A file named with one keeps it.
 */
export const ALIASES: Partial<Record<SniffedType, readonly string[]>> = {
	'image/jpeg': ['jpeg', 'jpe', 'jfif'],
	'image/heic': ['heif'],
	'image/tiff': ['tif'],
	'video/mp4': ['m4v', 'm4a', 'm4b'],
	'audio/mp4': ['m4b', 'm4v', 'mp4'],
	'video/quicktime': ['qt'],
	'audio/ogg': ['oga', 'ogv', 'opus'],
	'video/webm': ['weba', 'mkv', 'mka'],
	'audio/mpeg': ['mpga'],
	'text/plain': ['md', 'markdown', 'csv', 'tsv', 'text']
};

export { headersFor, INERT_TYPES, isInert, type InertType } from './headers';
