/**
 * Which types a browser shows without running anything, and the headers a server sends with a
 * stored user file. No DOM: it runs in a Worker or on a server, beside `sniffType`.
 *
 * A browser runs a file typed `text/html`, `application/xhtml+xml`, `text/xml` or (opened on its
 * own) `image/svg+xml` as a page, with the origin it came from. So a user's file is only ever
 * served or shown as one of `INERT_TYPES` (an SVG only after it has been cleaned), and anything
 * else is a download.
 */
import { plainName } from './names';

/**
 * Every type a blob from `showFile` can have, and every type `headersFor` lets a browser show in
 * place. None of them runs as a page. `image/svg+xml` is here only for SVG cleaned by
 * `sanitizeSvg`: an SVG as it came can hold scripts.
 */
export const INERT_TYPES = [
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'image/avif',
	'image/bmp',
	'image/x-icon',
	'image/svg+xml',
	'application/pdf',
	'audio/mpeg',
	'audio/wav',
	'audio/ogg',
	'audio/flac',
	'audio/mp4',
	'audio/webm',
	'video/mp4',
	'video/quicktime',
	'video/webm',
	'video/ogg',
	'text/plain;charset=utf-8',
	'application/octet-stream'
] as const;

export type InertType = (typeof INERT_TYPES)[number];

/** A type without its parameters, in lower case: `text/plain;charset=utf-8` is `text/plain`. */
const essence = (type: string) => type.split(';')[0].trim().toLowerCase();
const INERT = new Set<string>(INERT_TYPES.map(essence));

/** Whether a browser shows a file of this type without running it. */
export const isInert = (type: string): boolean => INERT.has(essence(type));

/** `attachment; filename="…"` with the name made safe for a header, and its UTF-8 form. */
function disposition(kind: 'inline' | 'attachment', name?: string): string {
	if (!name) return kind;
	const clean = plainName(name).replace(/["\\/]/g, '').trim();
	if (!clean) return kind;
	const ascii = clean.replace(/[^\x20-\x7e]/g, '_');
	const utf8 = encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
	return `${kind}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/**
 * The headers to send with a stored user file of this type (the type read from its bytes by
 * `sniffType`, never the one its name or uploader claimed), and with `name` the name a download
 * is saved under:
 *
 * - `Content-Type`: the type (text as UTF-8; nothing becomes `application/octet-stream`);
 * - `X-Content-Type-Options: nosniff`, so the browser never guesses another type;
 * - `Content-Disposition: attachment` for any type not in `INERT_TYPES` (HTML, XML, scripts,
 *   office files, unknown bytes), so it downloads and never opens; `inline` for the rest;
 * - `Content-Security-Policy: sandbox` on everything but a PDF, so even a file opened on its own
 *   runs no script and has no origin. A PDF goes without it: the browser's PDF viewer refuses
 *   to open in a sandboxed document. Its viewer runs in its own process and gives the PDF's
 *   scripts no access to the page's origin.
 *
 * An SVG is inert only once cleaned (`sanitizeSvg`): store the cleaned file, never the upload.
 */
export function headersFor(type: string | null | undefined, name?: string): Record<string, string> {
	const base = essence(type || '') || 'application/octet-stream';
	const inert = INERT.has(base);
	const headers: Record<string, string> = {
		'Content-Type': base.startsWith('text/') ? `${base}; charset=utf-8` : base,
		'X-Content-Type-Options': 'nosniff',
		'Content-Disposition': disposition(inert && base !== 'application/octet-stream' ? 'inline' : 'attachment', name)
	};
	if (base !== 'application/pdf') headers['Content-Security-Policy'] = 'sandbox';
	return headers;
}
