/** `cleanAny`: any file, cleaned for an app that decides for itself what it keeps. On its own, so a page that never needs it doesn't download it. */
import { CLAIMS, claimLabel, reject, safeName, textType, TEXT_NAMES, type Rejection } from './claims';
import { extensionOf, kindOf } from './kinds';
import { looksLikeBoxes, stripFile, type MetadataLevel } from './metadata';
import { bytesOf, textOf } from './read';
import { EXTENSION, looksLikeSvg, SNIFF_BYTES, sniffType, type SniffedType } from './sniff';

/** A type a browser may run: a page, a script, a drawing with one in it. */
const RUNS = /html|(java|ecma)script|[/+]xml$|^text\/xsl|^image\/svg|^(multipart|message)\//i;
const SHOWN = /^(image|video|audio)\/|^application\/pdf$/;
const PLAYED = /^(video|audio)\//;
const SVG: SniffedType = 'image/svg+xml';

/** The type a file any app may take goes by: what its bytes say, or what it says itself where that is more exact and harmless. */
function anyType(type: SniffedType | null, given: string, name: string): string {
	const plain = given.split(';')[0].trim().toLowerCase();
	const runs = RUNS.test(plain);
	if (type === null || type === 'application/zip' || type === 'application/gzip') return runs ? 'application/octet-stream' : given || (type ?? '');
	if (type === 'text/plain' || type === 'application/json') return !plain || runs || SHOWN.test(plain) ? (type === 'application/json' && extensionOf(name) === 'json' ? type : textType(name)) : given;
	// A recording goes by many names (audio/x-m4a), as does a camera's own picture, a TIFF inside.
	if (PLAYED.test(type) && PLAYED.test(plain)) return given;
	if ((type === 'image/tiff' || type === 'image/heic' || type === 'image/x-icon') && plain.startsWith('image/') && !(plain in EXTENSION) && !runs) return given;
	return type;
}

/**
 * Any file, cleaned for an app that decides for itself what it keeps: an SVG's scripts go, and a
 * photo's or a clip's metadata, as `cleanFile` does it. A file of any kind and size comes through,
 * typed by its bytes (a page or a script as plain text) and named safely; one there is nothing to
 * clean in comes back as it is. Turned away is only what would be a lie or a risk: a file named as
 * a picture, a clip or a PDF that is really text, an SVG that can't be cleaned, and one that can't
 * be read.
 */
export async function cleanAny(blob: Blob, name: string, { metadata = 'location' }: { metadata?: MetadataLevel } = {}): Promise<File | Rejection> {
	const label = name ? `“${name}”` : 'That file';
	const ext = extensionOf(name);
	const given = blob.type.split(';')[0].trim().toLowerCase();
	const claimed = CLAIMS.get(ext) ?? (given in EXTENSION && given !== 'text/plain' ? [given as SniffedType] : undefined);
	let body: Blob = blob;
	let type: SniffedType | null;
	try {
		const head = await bytesOf(blob.slice(0, SNIFF_BYTES));
		type = sniffType(head);
		const drawing = claimed?.includes(SVG);
		// An SVG can open with a long comment or doctype: look at all of it.
		if ((type === 'text/plain' || type === null) && blob.size > SNIFF_BYTES && (drawing || blob.size <= kindOf('svg').maxBytes) && looksLikeSvg(await textOf(blob))) type = SVG;
		if (type === SVG && TEXT_NAMES.has(ext)) type = 'text/plain';
		const text = type === 'text/plain' || type === 'application/json';
		if (blob.size > 0 && claimed && ((text && claimed.every((t) => SHOWN.test(t))) || (drawing && type === null))) return reject(name, 'type', `${label} isn’t really ${claimLabel(CLAIMS.has(ext) ? ext : EXTENSION[claimed[0]])} file`);
		if (type === SVG) {
			const { sanitizeSvg } = await import('./svg');
			const was = await textOf(blob);
			const clean = sanitizeSvg(was);
			if (!clean) return reject(name, 'unsafe', `${label} couldn’t be read`);
			if (clean !== was) body = new Blob([clean]);
		} else if (type) body = await stripFile(blob, type, metadata);
		// A clip under a brand of its own, or an old one with none, is made of the same boxes.
		else if (looksLikeBoxes(head)) body = await stripFile(blob, 'video/mp4', metadata);
	} catch {
		return reject(name, 'unreadable', `${label} couldn’t be read`);
	}
	const mime = blob.size === 0 && !RUNS.test(given) ? blob.type : anyType(type, blob.type, name);
	// Renamed only when its name says it's something else.
	const known = CLAIMS.get(ext);
	const wrong = type && known && !known.includes(type) && SHOWN.test(type) && !(PLAYED.test(type) && known.every((t) => PLAYED.test(t)));
	const named = safeName(name, wrong ? EXTENSION[type!] : null);
	if (body === blob && blob instanceof File && blob.name === named && blob.type === mime.toLowerCase()) return blob;
	return new File([body], named, { type: mime, lastModified: blob instanceof File ? blob.lastModified : Date.now() });
}
