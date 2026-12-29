/**
 * What a photo or a clip says about itself, removed from the bytes without decoding or re-encoding
 * it (so no quality is lost and it stays fast).
 *
 * - `location`: where the photo was taken goes (EXIF GPS, and XMP, IPTC and comments, which can
 *   repeat it). The camera, date and orientation stay, so an app can still show "taken on".
 * - `all`: everything but what drawing the picture needs (colour profile, JFIF/Adobe headers).
 *   A JPEG's orientation is kept in a minimal EXIF block so the photo still stands up the right way.
 *
 * - `keep`: nothing goes, for an app that shows where photos were taken.
 *
 * JPEG, PNG and WebP are cleaned here, and MP4, MOV, M4A, AVIF and HEIC in boxes.ts, which keeps
 * their length; other types come back as they are. `stripFile` is the same for a file on disk, and
 * reads only a clip's index, so a clip of any size takes little memory.
 */
import { stripBoxes } from './boxes';
import { bytesOf } from './read';

export type MetadataLevel = 'keep' | 'location' | 'all';

/** The types this reads. */
export const BOX_TYPES: ReadonlySet<string> = new Set(['video/mp4', 'video/quicktime', 'audio/mp4', 'image/avif', 'image/heic']);

/** Whether a file whose type isn't known starts as one made of boxes does. */
export function looksLikeBoxes(b: Uint8Array): boolean {
	return b.length >= 8 && ['ftyp', 'styp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(String.fromCharCode(...b.subarray(4, 8)));
}

/** The bytes with metadata removed, or the same array when there was nothing to remove. */
export function stripMetadata(bytes: Uint8Array, type: string, level: MetadataLevel): Uint8Array {
	return level !== 'keep' && BOX_TYPES.has(type) ? stripBoxes(bytes, level) : stripPhoto(bytes, type, level);
}

/** The pictures that are read whole. */
function stripPhoto(bytes: Uint8Array, type: string, level: MetadataLevel): Uint8Array {
	if (level === 'keep') return bytes;
	if (type === 'image/jpeg') return stripJpeg(bytes, level);
	if (type === 'image/png') return stripPng(bytes);
	if (type === 'image/webp') return stripWebp(bytes);
	return bytes;
}

/** `stripMetadata` for a blob: the same blob when there was nothing to remove. A clip is never read whole. */
export async function stripFile(blob: Blob, type: string, level: MetadataLevel): Promise<Blob> {
	if (level === 'keep') return blob;
	// Fetched with the first clip or phone photo, so a page that takes other files never downloads it.
	if (BOX_TYPES.has(type)) return (await import('./boxes')).stripBoxesIn(blob, level);
	if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') return blob;
	const bytes = await bytesOf(blob);
	const out = stripPhoto(bytes, type, level);
	return out === bytes ? blob : new Blob([out as BlobPart], { type: blob.type });
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/* ---------- JPEG ---------- */

/** Segments that drawing needs: JFIF (APP0), ICC profile (APP2), Adobe colour transform (APP14). */
const JPEG_KEEP_ALL = new Set([0xe0, 0xe2, 0xee]);

/** Where a scan's picture data ends: the next marker that isn't part of it (`FF 00`, a restart, a fill byte). */
function scanEnd(b: Uint8Array, at: number): number {
	for (let i = at; i + 1 < b.length; i++) {
		if (b[i] !== 0xff) continue;
		const next = b[i + 1];
		if (next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return i;
	}
	return b.length;
}

/**
 * Reads on past anything a browser reads on past (stray bytes, a part cut short), so the metadata
 * goes from every photo that still shows, and never drops a byte of the picture itself.
 */
export function stripJpeg(b: Uint8Array, level: 'location' | 'all'): Uint8Array {
	if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return b;
	const parts: Uint8Array[] = [b.subarray(0, 2)];
	let orientation = 1;
	let changed = false;
	/** Past the first scan, a damaged picture's own bytes can look like a part: only what names itself as metadata goes. */
	let scanned = false;
	let at = 2;
	while (at < b.length) {
		if (b[at] !== 0xff) {
			// Stray bytes: a browser skips to the next marker.
			const next = b.indexOf(0xff, at);
			const end = next < 0 ? b.length : next;
			parts.push(b.subarray(at, end));
			at = end;
			continue;
		}
		if (at + 4 > b.length) {
			parts.push(b.subarray(at));
			break;
		}
		const marker = b[at + 1];
		if (marker === 0xff) {
			at++;
			continue;
		}
		// The end of the picture. A phone may keep more after it: a second photo, a clip.
		if (marker === 0xd9) {
			const rest = withoutPlaces(b.subarray(at));
			if (rest.changed) changed = true;
			parts.push(rest.bytes);
			break;
		}
		if (marker === 0 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			parts.push(b.subarray(at, at + 2));
			at += 2;
			continue;
		}
		const length = u16(b, at + 2);
		const end = Math.min(b.length, at + 2 + Math.max(2, length));
		// A scan: its header, then the picture data, up to the next part.
		if (marker === 0xda) {
			const next = scanEnd(b, end);
			parts.push(b.subarray(at, next));
			at = next;
			scanned = true;
			continue;
		}
		const segment = b.subarray(at, end);
		const payload = b.subarray(Math.min(at + 4, end), end);
		const app = marker >= 0xe0 && marker <= 0xef;
		const isExif = marker === 0xe1 && ascii(payload, 0, 6) === 'Exif\0\0';
		if (isExif) {
			const o = exifOrientation(payload.subarray(6));
			if (o) orientation = o;
		}
		let keep: boolean;
		if (scanned) keep = !((isExif && level === 'all') || (marker === 0xe1 && ascii(payload, 0, 20) === 'http://ns.adobe.com/') || (marker === 0xed && ascii(payload, 0, 9) === 'Photoshop'));
		else if (level === 'all') keep = !(app || marker === 0xfe) || JPEG_KEEP_ALL.has(marker);
		else keep = !(marker === 0xfe || marker === 0xed || (marker === 0xe1 && !isExif));
		if (!keep) {
			changed = true;
		} else if (isExif && level === 'location') {
			const copy = segment.slice();
			if (removeGps(copy.subarray(10))) changed = true;
			parts.push(copy);
		} else parts.push(segment);
		at = end;
	}
	if (!changed) return b;
	// After JFIF's APP0 when there is one: it has to come first.
	if (level === 'all' && orientation !== 1) parts.splice(parts[1]?.[1] === 0xe0 ? 2 : 1, 0, orientationSegment(orientation));
	return concat(parts);
}

const bytesOfText = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const EXIF_HEAD = bytesOfText('Exif\0\0');
const XMP_HEAD = bytesOfText('http://ns.adobe.com/x');
/** The box a phone's clip keeps its place in ("©xyz"). */
const CLIP_PLACE = new Uint8Array([0xa9, 0x78, 0x79, 0x7a]);

/** Where `what` is in `b`, from `at` on; -1 when it isn't. */
function find(b: Uint8Array, what: Uint8Array, at: number): number {
	for (let i = b.indexOf(what[0], at); i >= 0; i = b.indexOf(what[0], i + 1)) if (what.every((v, k) => b[i + k] === v)) return i;
	return -1;
}

/**
 * What comes after a JPEG's end, with the places in it blanked: another photo's EXIF and XMP (a
 * depth or HDR picture), a clip's own (a motion photo). Its length stays, as other parts point into it.
 */
function withoutPlaces(rest: Uint8Array): { bytes: Uint8Array; changed: boolean } {
	const out = rest.slice();
	let changed = false;
	/** Each JPEG part (FF E1, its length) that opens with `head`: what's after the head. The next is looked for past it, so each byte is read once. */
	const each = (head: Uint8Array, blank: (inside: Uint8Array) => boolean) => {
		for (let i = find(out, head, 4), end; i >= 0; i = find(out, head, end)) {
			end = i + head.length;
			if (out[i - 4] !== 0xff || out[i - 3] !== 0xe1) continue;
			end = Math.max(end, Math.min(out.length, i - 2 + u16(out, i - 2)));
			if (blank(out.subarray(i + head.length, end))) changed = true;
		}
	};
	each(EXIF_HEAD, removeGps);
	each(XMP_HEAD, (inside) => !!inside.fill(0x20));
	for (let i = find(out, CLIP_PLACE, 4); i >= 0; i = find(out, CLIP_PLACE, i + 4)) {
		const size = ((out[i - 4] << 24) | (out[i - 3] << 16) | (out[i - 2] << 8) | out[i - 1]) >>> 0;
		// The box, then its text's length and language, then the text.
		if (size < 12 || size > 512 || i - 4 + size > out.length) continue;
		out.fill(0x20, i + 8, i - 4 + size);
		changed = true;
	}
	return { bytes: changed ? out : rest, changed };
}

type Tiff = { le: boolean; get16: (at: number) => number; get32: (at: number) => number; ok: boolean };

function tiff(t: Uint8Array): Tiff {
	const le = t[0] === 0x49 && t[1] === 0x49;
	const be = t[0] === 0x4d && t[1] === 0x4d;
	const get16 = (at: number) => (at + 2 > t.length ? 0 : le ? t[at] | (t[at + 1] << 8) : (t[at] << 8) | t[at + 1]);
	const get32 = (at: number) =>
		at + 4 > t.length ? 0 : le ? (t[at] | (t[at + 1] << 8) | (t[at + 2] << 16) | (t[at + 3] << 24)) >>> 0 : ((t[at] << 24) | (t[at + 1] << 16) | (t[at + 2] << 8) | t[at + 3]) >>> 0;
	return { le, get16, get32, ok: (le || be) && get16(2) === 42 };
}

/** The orientation tag (0x0112) in IFD0, or 0. */
export function exifOrientation(t: Uint8Array): number {
	const x = tiff(t);
	if (!x.ok) return 0;
	const ifd = x.get32(4);
	const n = x.get16(ifd);
	for (let k = 0; k < n; k++) {
		const e = ifd + 2 + k * 12;
		if (x.get16(e) === 0x0112) {
			const v = x.get16(e + 8);
			return v >= 1 && v <= 8 ? v : 0;
		}
	}
	return 0;
}

const TYPE_BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

/** Blanks every GPS IFD (its entries and the values they point at) in place, as much of each as is there. True when there was one. */
export function removeGps(t: Uint8Array): boolean {
	const x = tiff(t);
	if (!x.ok) return false;
	let found = false;
	const seen = new Set<number>();
	// Each photo's own IFD, then the next (the thumbnail's).
	for (let ifd = x.get32(4); ifd && ifd < t.length && !seen.has(ifd); ifd = x.get32(ifd + 2 + x.get16(ifd) * 12)) {
		seen.add(ifd);
		const n = x.get16(ifd);
		for (let k = 0; k < n && ifd + 2 + k * 12 + 12 <= t.length; k++) {
			const e = ifd + 2 + k * 12;
			if (x.get16(e) !== 0x8825) continue;
			const gps = x.get32(e + 8);
			if (!gps || gps + 2 > t.length) continue;
			const count = x.get16(gps);
			for (let g = 0; g < count && gps + 2 + g * 12 + 12 <= t.length; g++) {
				const ge = gps + 2 + g * 12;
				const size = (TYPE_BYTES[x.get16(ge + 2)] ?? 1) * x.get32(ge + 4);
				const at = x.get32(ge + 8);
				if (size > 4 && at < t.length) t.fill(0, at, Math.min(t.length, at + size));
			}
			t.fill(0, gps, Math.min(t.length, gps + 2 + count * 12 + 4));
			found = true;
		}
		if (seen.size > 8) break;
	}
	return found;
}

/** A minimal EXIF APP1 that only says which way up the photo is. */
function orientationSegment(orientation: number): Uint8Array {
	// "Exif\0\0", then big-endian TIFF: header, IFD0 at 8 with one SHORT entry, no next IFD.
	const tiffBytes = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
	const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiffBytes];
	const length = payload.length + 2;
	return new Uint8Array([0xff, 0xe1, length >> 8, length & 0xff, ...payload]);
}

/* ---------- PNG ---------- */

/** Text and EXIF chunks (where camera data, XMP and location live) and the save time. */
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

export function stripPng(b: Uint8Array): Uint8Array {
	if (b.length < 8 || b[0] !== 0x89 || ascii(b, 1, 3) !== 'PNG') return b;
	const parts: Uint8Array[] = [b.subarray(0, 8)];
	let changed = false;
	let at = 8;
	while (at + 12 <= b.length) {
		const length = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
		// The last part of a file cut short is as much of it as came.
		const end = Math.min(b.length, at + 12 + length);
		const type = ascii(b, at + 4, 4);
		if (PNG_DROP.has(type)) changed = true;
		else parts.push(b.subarray(at, end));
		at = end;
		if (type === 'IEND') break;
	}
	if (!changed) return b;
	if (at < b.length) parts.push(b.subarray(at));
	return concat(parts);
}

/* ---------- WebP ---------- */

export function stripWebp(b: Uint8Array): Uint8Array {
	if (b.length < 20 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return b;
	const parts: Uint8Array[] = [];
	let changed = false;
	let at = 12;
	while (at + 8 <= b.length) {
		const size = (b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24)) >>> 0;
		const end = Math.min(b.length, at + 8 + size + (size & 1));
		const fourcc = ascii(b, at, 4);
		if (fourcc === 'EXIF' || fourcc === 'XMP ') changed = true;
		else if (fourcc === 'VP8X') {
			const copy = b.slice(at, end);
			copy[8] &= ~0x0c; // The EXIF and XMP flags.
			parts.push(copy);
		} else parts.push(b.subarray(at, end));
		at = end;
	}
	if (!changed) return b;
	const body = concat(parts);
	const size = body.length + 4;
	const header = new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff, 0x57, 0x45, 0x42, 0x50]);
	return concat([header, body]);
}
