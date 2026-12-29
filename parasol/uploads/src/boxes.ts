/**
 * The place a video or a phone's photo was taken, removed from files made of boxes: MP4, MOV, M4V,
 * M4A, AVIF and HEIC. Nothing is encoded again and the file keeps its length, as its tables point
 * into it by position: what goes is blanked where it is, and a box with nothing left to say is
 * renamed `free`, which every reader skips.
 *
 * The file is read in slices (its index, never its pictures or sound), so a clip of any size takes
 * little memory. What a file claims about itself is never trusted: a box ends where the one around
 * it does, the work is bounded by the limits below, and nothing that a picture, a track or the
 * index itself uses is written over, whatever else points at it.
 *
 * A place can be in:
 * - `udta`, on the clip, a track or a fragment: `©xyz`, `loci`, and a comment;
 * - `meta`, with named values (`com.apple.quicktime.location.…`), in the same places and on the file;
 * - XMP, in a `uuid` box, in `udta` or as an item of its own;
 * - Exif, as an item of a photo;
 * - a track of its own, with a place for every moment (a phone's, an action camera's, a drone's).
 */

import { exifOrientation, removeGps } from './metadata';
import { bytesOf } from './read';

type Level = 'location' | 'all';
/** A step of the reading: asks for bytes, and is handed as many as there are. */
type Scan<T> = Generator<{ at: number; size: number }, T, Uint8Array>;
/** Bytes to write over: all `fill`, or `bytes`. */
type Cut = { at: number; end: number; fill: number; bytes?: Uint8Array };
type Span = [at: number, end: number];
type Box = { at: number; head: number; end: number; type: string };

/** How much is read at once: a whole fragment's index, or a run of small boxes. */
const WINDOW = 16 * 1024;
/** The most boxes looked at in one file. */
const MAX_BOXES = 500_000;
/** The largest table read whole (a track's sample sizes). */
const MAX_TABLE = 16 * 1024 * 1024;
/** The most Exif, XMP or named values read, for one item and for a whole file. */
const MAX_ITEM = 16 * 1024 * 1024;
const MAX_ITEMS = 64 * 1024 * 1024;
/** The most pieces a photo's items may be in. */
const MAX_EXTENTS = 200_000;
/** The most stretches between a clip's samples that are looked at. */
const MAX_GAPS = 20_000;
/** The most a box holding one place or one comment is blanked for: a larger one is damaged, and what follows it isn't its own. */
const MAX_NOTE = 64 * 1024;

const latin = (b: Uint8Array, at: number, end: number): string => {
	let out = '';
	for (let i = at; i < Math.min(end, b.length); i += 0x2000) out += String.fromCharCode(...b.subarray(i, Math.min(i + 0x2000, end)));
	return out;
};
const u16 = (b: Uint8Array, at: number) => ((b[at] << 8) | b[at + 1]) >>> 0;
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 2 ** 32 + u32(b, at + 4);
const FREE = Uint8Array.from('free', (c) => c.charCodeAt(0));

/** A named value that says where. */
const PLACE_KEY = /location|gps|iso6709|latitude|longitude|altitude/i;
/** A named value that is a comment, which can repeat it. */
const COMMENT_KEY = /\.comment$/i;
/** XMP that says where. */
const PLACE_XMP = /gps|locat|latitude|longitude|geo:|:city|country|province|:state\b|address/i;
/** XMP that says how a picture is drawn (an HDR photo's gain map, a portrait's depth) rather than about it. */
const DRAWING_XMP = /HDRGainMap|hdrgm|HDRToneMap|apdi:|depthData|depthBlur|GDepth|portraitEffects|semanticSegmentation/i;
const XMP_UUID = 'be7acfcb97a942e89c71999491e3afac';
/** Tracks of measurements that hold a place: action cameras, Google's camera motion, drones, camcorders. */
const PLACE_TRACKS = new Set(['gpmd', 'camm', 'djmd', 'dbgi', 'rtmd']);
/** Boxes that are the file's own index: no item or sample is inside one. */
const INDEX = new Set(['ftyp', 'styp', 'moov', 'moof', 'meta', 'sidx', 'mfra']);

/** What a scan knows so far. */
type File = {
	/** Where the file starts and ends: inside another, for a photo that holds its clip. */
	base: number;
	end: number;
	level: Level;
	/** The last bytes read. */
	window: Uint8Array;
	windowAt: number;
	boxes: number;
	items: number;
	/** What is written over, inside boxes of this module's choosing. */
	cuts: Cut[];
	/** What an item or a table points at: written over only where nothing else uses it. */
	wanted: Cut[];
	kept: Span[];
	/** Where the index itself holds items' bytes (`idat`). */
	inIndex: Span[];
	/** The sample tables of the tracks that stay, read only when something is wanted. */
	tables: Box[];
	/** The tracks taken out, and every track's usual sample size (for fragments). */
	gone: Set<number>;
	usual: Map<number, number>;
};

/* ---------- reading ---------- */

function* read(f: File, at: number, size: number): Scan<Uint8Array> {
	const from = at - f.windowAt;
	if (from < 0 || from + size > f.window.length) {
		f.window = yield { at, size: Math.max(size, WINDOW) };
		f.windowAt = at;
		return f.window.subarray(0, size);
	}
	return f.window.subarray(from, from + size);
}

/** Everything in a box, or null when it's larger than `most`. */
function* inside(f: File, box: Box, most: number): Scan<Uint8Array | null> {
	const size = box.end - box.at - box.head;
	return size > most ? null : (yield* read(f, box.at + box.head, size)).slice();
}

/** The boxes from `at` to `end`, up to one that can't be a box. */
function* boxesIn(f: File, at: number, end: number): Scan<Box[]> {
	const out: Box[] = [];
	while (end - at >= 8 && f.boxes < MAX_BOXES) {
		const h = yield* read(f, at, Math.min(16, end - at));
		if (h.length < 8) break;
		let size = u32(h, 0);
		let head = 8;
		if (size === 1) {
			if (h.length < 16) break;
			size = u64(h, 8);
			head = 16;
		} else if (size === 0) size = end - at;
		if (size < head) break;
		f.boxes++;
		const box = { at, head, end: Math.min(end, at + size), type: latin(h, 4, 8) };
		out.push(box);
		at = box.end;
	}
	return out;
}
const childrenOf = (f: File, box: Box, skip = 0) => boxesIn(f, box.at + box.head + skip, box.end);

/* ---------- writing ---------- */

/** Empties a box and renames it `free`. */
function drop(f: File, box: Box): void {
	f.cuts.push({ at: box.at + 4, end: box.at + 8, fill: 0, bytes: FREE }, { at: box.at + box.head, end: box.end, fill: 0 });
}

/** `drop` for a box that holds one short thing. A damaged one's length can take in what follows it: only its start is blanked. */
function dropNote(f: File, box: Box): void {
	if (box.end - box.at <= MAX_NOTE) drop(f, box);
	else f.cuts.push({ at: box.at + box.head, end: Math.min(box.end, box.at + box.head + 1024), fill: 0 });
}

/** A box's dates blanked: made and changed, at its start after the version. */
function* undate(f: File, box: Box): Scan<void> {
	const at = box.at + box.head;
	const b = yield* read(f, at, Math.min(20, box.end - at));
	const end = 4 + (b[0] === 1 ? 16 : 8);
	if (b.length >= end && b.subarray(4, end).some(Boolean)) f.cuts.push({ at: at + 4, end: at + end, fill: 0 });
}

/* ---------- XMP ---------- */

/** Whether an XMP packet goes: all but one that only says how to draw the picture. */
const xmpGoes = (text: string) => !!text.trim() && !(DRAWING_XMP.test(text) && !PLACE_XMP.test(text));

function* xmpBox(f: File, box: Box, skip = 0): Scan<void> {
	const b = yield* inside(f, box, MAX_ITEM);
	if (!b || xmpGoes(latin(b, skip, b.length))) drop(f, box);
}

function* uuidBox(f: File, box: Box): Scan<void> {
	const id = yield* read(f, box.at + box.head, 16);
	if (box.end - box.at - box.head >= 16 && [...id].map((v) => v.toString(16).padStart(2, '0')).join('') === XMP_UUID) yield* xmpBox(f, box, 16);
}

/* ---------- udta and meta ---------- */

function* userData(f: File, box: Box): Scan<void> {
	if (f.level === 'all') return drop(f, box);
	for (const b of yield* childrenOf(f, box)) {
		if (b.type === '\xa9xyz' || b.type === 'loci' || b.type === '\xa9cmt') dropNote(f, b);
		else if (b.type === 'GPMF' || b.type === 'gps ') drop(f, b);
		else if (b.type === 'XMP_') yield* xmpBox(f, b);
		else if (b.type === 'meta') yield* metaBox(f, b, false);
		else if (b.type === 'uuid') yield* uuidBox(f, b);
	}
}

/** A `meta` box, of a clip, a track, a fragment or (`ofFile`) the whole file, where a photo keeps its items. */
function* metaBox(f: File, box: Box, ofFile: boolean): Scan<void> {
	// QuickTime's has no version before its first box.
	const start = yield* read(f, box.at + box.head, 8);
	const boxes = yield* childrenOf(f, box, latin(start, 4, 8) === 'hdlr' ? 0 : 4);
	const one = (type: string) => boxes.find((b) => b.type === type);
	const list = one('iinf');
	const where = one('iloc');
	if (f.level === 'all' && !ofFile && !list) return drop(f, box);
	if (list && where) {
		const own = one('idat');
		if (own) f.inIndex.push([own.at + own.head, own.end]);
		yield* itemsOf(f, list, where, own);
	}

	const keys = one('keys');
	const goes = new Set<number>();
	const names = keys && (yield* inside(f, keys, MAX_ITEM));
	if (names)
		for (let at = 8, n = 1; at + 8 <= names.length; n++) {
			const size = u32(names, at);
			if (size < 8) break;
			const name = latin(names, at + 8, Math.min(at + size, at + 256));
			if (PLACE_KEY.test(name) || COMMENT_KEY.test(name) || name === '\xa9xyz' || name === '\xa9cmt') goes.add(n);
			at += size;
		}
	for (const b of boxes) {
		if (b.type === 'ilst') {
			if (f.level === 'all') {
				drop(f, b);
				continue;
			}
			for (const item of yield* childrenOf(f, b)) {
				const index = item.type.split('').reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
				if (goes.has(index) || item.type === '\xa9xyz' || item.type === 'loci' || item.type === '\xa9cmt') dropNote(f, item);
				else if (item.type === '----') {
					// A value under a name of its own: the name is in one of its first boxes.
					const head = yield* read(f, item.at + item.head, Math.min(512, item.end - item.at - item.head));
					const at = latin(head, 0, head.length).indexOf('name');
					if (at >= 4 && PLACE_KEY.test(latin(head, at + 4, at - 4 + Math.max(8, u32(head, at - 4))))) drop(f, item);
				}
			}
		} else if (b.type === 'xml ' || b.type === 'bxml') {
			const text = f.level === 'all' ? null : yield* inside(f, b, MAX_ITEM);
			if (!text || b.type === 'bxml' || PLACE_XMP.test(latin(text, 0, text.length))) drop(f, b);
		} else if (b.type === 'uuid') yield* uuidBox(f, b);
	}
}

/* ---------- a photo's items ---------- */

type Item = 'exif' | 'xmp';

/** Which of a photo's items are Exif or XMP. */
function* itemKinds(f: File, list: Box): Scan<Map<number, Item>> {
	const out = new Map<number, Item>();
	const start = yield* read(f, list.at + list.head, 4);
	for (const b of yield* childrenOf(f, list, start[0] === 0 ? 6 : 8)) {
		if (b.type !== 'infe') continue;
		const e = yield* read(f, b.at + b.head, Math.min(512, b.end - b.at - b.head));
		const wide = e[0] === 3 ? 2 : 0;
		const id = wide ? u32(e, 4) : u16(e, 4);
		// From version 2 an item has a type; before it, only its name and what's in it, as text.
		const type = e[0] >= 2 ? latin(e, 8 + wide, 12 + wide) : '';
		const text = latin(e, type ? 12 + wide : 8, e.length);
		if (type === 'Exif' || (!type && /^Exif\0/i.test(text))) out.set(id, 'exif');
		else if ((!type || type === 'mime') && /rdf\+xml/i.test(text)) out.set(id, 'xmp');
	}
	return out;
}

/** Where each item's bytes are: a list of pieces, as `iloc` gives them. Null when that can't be told. */
function* itemPieces(f: File, where: Box, own: Box | undefined): Scan<Map<number, Span[]> | null> {
	const b = yield* inside(f, where, MAX_ITEM);
	if (!b || b.length < 8 || b[0] > 2) return null;
	const [offsets, lengths, bases, indexes] = [b[4] >> 4, b[4] & 15, b[5] >> 4, b[0] ? b[5] & 15 : 0];
	if ([offsets, lengths, bases, indexes].some((n) => n !== 0 && n !== 4 && n !== 8)) return null;
	const number = (at: number, size: number) => (size === 8 ? u64(b, at) : size === 4 ? u32(b, at) : 0);
	const wide = b[0] === 2 ? 2 : 0;
	const count = wide ? u32(b, 6) : u16(b, 6);
	const out = new Map<number, Span[]>();
	let total = 0;
	let at = 8 + wide;
	for (let n = 0; n < count && at + 4 <= b.length; n++) {
		const id = wide ? u32(b, at) : u16(b, at);
		at += 2 + wide;
		const how = b[0] ? b[at + 1] & 15 : 0;
		if (b[0]) at += 2;
		const elsewhere = u16(b, at) !== 0;
		const base = number(at + 2, bases);
		let pieces = u16(b, at + 2 + bases);
		at += 4 + bases;
		// Pieces that say nothing are all the same one.
		if (!offsets && !lengths && !indexes) pieces = Math.min(pieces, 1);
		const spans: Span[] = [];
		for (; pieces > 0 && at + indexes + offsets + lengths <= b.length; pieces--) {
			if (++total > MAX_EXTENTS) return null;
			const offset = base + number(at + indexes, offsets);
			const length = number(at + indexes + offsets, lengths);
			at += indexes + offsets + lengths;
			// Counted from the file's start, or from the box beside this one.
			const from = how === 1 && own ? own.at + own.head : f.base;
			const to = how === 1 && own ? own.end : f.end;
			const s = from + offset;
			if (!elsewhere && how < 2 && (how === 0 || own) && s < to) spans.push([s, Math.min(to, length ? s + length : to)]);
		}
		out.set(id, spans);
	}
	return out;
}

function* itemsOf(f: File, list: Box, where: Box, own: Box | undefined): Scan<void> {
	const kinds = yield* itemKinds(f, list);
	if (!kinds.size) return;
	const pieces = yield* itemPieces(f, where, own);
	if (!pieces) return;
	for (const [id, spans] of pieces) {
		const kind = kinds.get(id);
		if (!kind) {
			for (const s of spans) f.kept.push(s);
			continue;
		}
		const size = spans.reduce((n, [a, b]) => n + b - a, 0);
		const some = Math.min(size, MAX_ITEM, MAX_ITEMS - f.items);
		if (some <= 0) continue;
		f.items += some;
		const bytes = new Uint8Array(some);
		let at = 0;
		for (const [a, b] of spans) {
			if (at >= some) break;
			const piece = yield* read(f, a, Math.min(b - a, some - at));
			bytes.set(piece, at);
			at += Math.min(b - a, some - at);
		}
		if (kind === 'xmp') {
			if (some < size || xmpGoes(latin(bytes, 0, some))) for (const [a, b] of spans) f.wanted.push({ at: a, end: b, fill: 0x20 });
			continue;
		}
		const clean = cleanExif(bytes, f.level);
		if (!clean) continue;
		at = 0;
		for (const [a, b] of spans) {
			const end = Math.min(some, at + b - a);
			const piece = clean.subarray(at, end);
			if (piece.some((v, i) => v !== bytes[at + i])) f.wanted.push({ at: a, end: a + piece.length, fill: 0, bytes: piece });
			at = end;
			if (at >= some) break;
		}
	}
}

/** An Exif item with its place blanked (or all but which way up it is), or null when it has none. */
function cleanExif(item: Uint8Array, level: Level): Uint8Array | null {
	// Four bytes say how far on the TIFF part starts; when they're wrong, it's looked for, as readers do.
	const isTiff = (at: number) => (item[at] === 0x49 && item[at + 1] === 0x49 && item[at + 2] === 42 && item[at + 3] === 0) || (item[at] === 0x4d && item[at + 1] === 0x4d && item[at + 2] === 0 && item[at + 3] === 42);
	let at = item.length > 8 ? 4 + u32(item, 0) : 0;
	if (!isTiff(at)) for (at = 0; at < Math.min(item.length, MAX_NOTE) && !isTiff(at); ) at++;
	if (!isTiff(at)) return null;
	const out = item.slice();
	const tiff = out.subarray(at);
	if (level === 'location') return removeGps(tiff) ? out : null;
	const up = exifOrientation(tiff);
	tiff.fill(0);
	// One entry, the orientation; or a list of none.
	if (tiff.length >= 26) tiff.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, up ? 1 : 0, ...(up ? [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, up] : [])]);
	return out;
}

/* ---------- tracks ---------- */

/** Where a track's samples are, a span for each chunk. Null when its tables can't be read. */
function* samplesOf(f: File, table: Box): Scan<Span[] | null> {
	const boxes = yield* childrenOf(f, table);
	const whole = function* (...types: string[]): Scan<Uint8Array | null> {
		const box = boxes.find((b) => types.includes(b.type));
		return box ? yield* inside(f, box, MAX_TABLE) : null;
	};
	const runs = yield* whole('stsc');
	const sizes = yield* whole('stsz', 'stz2');
	const wide = !boxes.some((b) => b.type === 'stco');
	const chunks = yield* whole('stco', 'co64');
	if (!runs || !sizes || !chunks || sizes.length < 12 || chunks.length < 8 || runs.length < 8) return null;
	const compact = boxes.some((b) => b.type === 'stz2') && !boxes.some((b) => b.type === 'stsz');
	const same = compact ? 0 : u32(sizes, 4);
	const bits = compact ? sizes[7] : 32;
	const listed = Math.min(u32(sizes, 8), same ? Infinity : Math.floor(((sizes.length - 12) * 8) / (bits || 32)));
	const sizeOf = (n: number) => (bits === 32 ? u32(sizes, 12 + n * 4) : bits === 16 ? u16(sizes, 12 + n * 2) : bits === 8 ? sizes[12 + n] : n & 1 ? sizes[12 + (n >> 1)] & 15 : sizes[12 + (n >> 1)] >> 4);
	const step = wide ? 8 : 4;
	const count = Math.min(u32(chunks, 4), Math.floor((chunks.length - 8) / step));
	const rules = Math.min(u32(runs, 4), Math.floor((runs.length - 8) / 12));
	const out: Span[] = [];
	let rule = 0;
	let sample = 0;
	for (let c = 0; c < count && sample < listed; c++) {
		while (rule + 1 < rules && u32(runs, 8 + (rule + 1) * 12) <= c + 1) rule++;
		const n = Math.min(rules ? u32(runs, 12 + rule * 12) : 0, listed - sample);
		let size = same * n;
		if (!same) for (let i = 0; i < n; i++) size += sizeOf(sample + i);
		sample += n;
		const at = f.base + (wide ? u64(chunks, 8 + c * step) : u32(chunks, 8 + c * step));
		const last = out[out.length - 1];
		if (last?.[1] === at) last[1] = Math.min(f.end, at + size);
		else if (size && at < f.end) out.push([at, Math.min(f.end, at + size)]);
	}
	return out;
}

/** Whether a track says where, moment by moment. */
function* isPlaceTrack(f: File, table: Box, handler: string): Scan<boolean> {
	const about = (yield* childrenOf(f, table)).find((b) => b.type === 'stsd');
	if (!about) return false;
	const b = yield* read(f, about.at + about.head, Math.min(MAX_NOTE, about.end - about.at - about.head));
	const format = latin(b, 12, 16);
	if (PLACE_TRACKS.has(format)) return true;
	if (handler !== 'meta') return false;
	return f.level === 'all' || PLACE_KEY.test(latin(b, 16, b.length)) || /gpx|nmea|geojson/i.test(latin(b, 16, b.length));
}

function* track(f: File, box: Box): Scan<void> {
	let id = 0;
	let handler = '';
	let table: Box | undefined;
	const boxes = yield* childrenOf(f, box);
	const media = boxes.find((b) => b.type === 'mdia');
	const parts = media ? yield* childrenOf(f, media) : [];
	for (const b of [...boxes, ...parts]) {
		if (b.type === 'tkhd') {
			const h = yield* read(f, b.at + b.head, Math.min(24, b.end - b.at - b.head));
			id = u32(h, h[0] === 1 ? 20 : 12);
		} else if (b.type === 'hdlr') handler = latin(yield* read(f, b.at + b.head, Math.min(12, b.end - b.at - b.head)), 8, 12);
		else if (b.type === 'minf') table = (yield* childrenOf(f, b)).find((x) => x.type === 'stbl');
	}
	if (table && (yield* isPlaceTrack(f, table, handler))) {
		const samples = yield* samplesOf(f, table);
		for (const [at, end] of samples ?? []) f.wanted.push({ at, end, fill: 0 });
		drop(f, box);
		f.gone.add(id);
		return;
	}
	if (table) f.tables.push(table);
	for (const b of [...boxes, ...parts]) {
		if (b.type === 'udta') yield* userData(f, b);
		else if (b.type === 'meta') yield* metaBox(f, b, false);
		else if (b.type === 'uuid') yield* uuidBox(f, b);
		else if (f.level === 'all' && (b.type === 'tkhd' || b.type === 'mdhd')) yield* undate(f, b);
	}
}

function* movie(f: File, box: Box): Scan<void> {
	for (const b of yield* childrenOf(f, box)) {
		if (b.type === 'trak') yield* track(f, b);
		else if (b.type === 'udta') yield* userData(f, b);
		else if (b.type === 'meta') yield* metaBox(f, b, false);
		else if (b.type === 'uuid') yield* uuidBox(f, b);
		else if (b.type === 'mvhd' && f.level === 'all') yield* undate(f, b);
		else if (b.type === 'mvex')
			for (const t of yield* childrenOf(f, b))
				if (t.type === 'trex') {
					const x = yield* read(f, t.at + t.head, 20);
					if (x.length >= 20) f.usual.set(u32(x, 4), u32(x, 16));
				}
	}
}

/** A fragment: more of each track, with its own index. */
function* fragment(f: File, box: Box): Scan<void> {
	/** Where the next track's samples are when it doesn't say: after the one before it. */
	let next = box.at;
	for (const b of yield* childrenOf(f, box)) {
		if (b.type === 'udta') yield* userData(f, b);
		else if (b.type === 'meta') yield* metaBox(f, b, false);
		else if (b.type === 'uuid') yield* uuidBox(f, b);
		if (b.type !== 'traf') continue;
		const boxes = yield* childrenOf(f, b);
		const head = boxes.find((x) => x.type === 'tfhd');
		const h = head ? (yield* read(f, head.at + head.head, Math.min(40, head.end - head.at - head.head))).slice() : new Uint8Array(0);
		const gone = h.length >= 8 && f.gone.has(u32(h, 4));
		if (gone) drop(f, b);
		else
			for (const x of boxes) {
				if (x.type === 'udta') yield* userData(f, x);
				else if (x.type === 'meta') yield* metaBox(f, x, false);
				else if (x.type === 'uuid') yield* uuidBox(f, x);
			}
		if (h.length < 8) continue;
		const flags = u32(h, 0);
		let at = 8;
		let base = flags & 0x20000 ? box.at : next;
		if (flags & 1) {
			base = f.base + u64(h, at);
			at += 8;
		}
		if (flags & 2) at += 4;
		if (flags & 8) at += 4;
		const usual = flags & 0x10 ? u32(h, at) : (f.usual.get(u32(h, 4)) ?? 0);
		next = base;
		for (const run of boxes.filter((x) => x.type === 'trun')) {
			const r = yield* inside(f, run, MAX_TABLE);
			if (!r || r.length < 8) continue;
			const has = u32(r, 0);
			const n = u32(r, 4);
			let p = 8;
			if (has & 1) {
				next = base + (u32(r, p) | 0);
				p += 4;
			}
			if (has & 4) p += 4;
			const step = [0x100, 0x200, 0x400, 0x800].reduce((sum, bit) => sum + (has & bit ? 4 : 0), 0);
			let size = usual * n;
			if (has & 0x200) {
				size = 0;
				for (let i = 0, q = p + (has & 0x100 ? 4 : 0); i < n && q + 4 <= r.length; i++, q += step) size += u32(r, q);
			}
			const span: Span = [Math.max(f.base, next), Math.min(f.end, next + size)];
			next += size;
			if (span[1] <= span[0]) continue;
			if (gone) f.wanted.push({ at: span[0], end: span[1], fill: 0 });
			else f.kept.push(span);
		}
	}
}

/* ---------- the whole file ---------- */

/**
 * An index left among the pictures: a camera that writes one every few seconds, in case it's cut
 * off, turns the earlier ones into bytes nothing uses, place and all (Apple's renames it `hoov`).
 */
function* leftOver(f: File, data: Box): Scan<void> {
	let at = data.at + data.head;
	let gaps = 0;
	for (const [from, to] of merge([...f.kept, ...f.wanted.map((c): Span => [c.at, c.end]), [data.end, data.end]])) {
		if (to < at) continue;
		if (from > data.end || ++gaps > MAX_GAPS) break;
		if (from - at >= 16) {
			const cuts = f.cuts.length;
			for (const b of yield* boxesIn(f, at, from)) {
				if (b.type === 'moov' || b.type === 'hoov') yield* movie(f, b);
				else if (b.type === 'moof') yield* fragment(f, b);
			}
			f.wanted.push(...f.cuts.splice(cuts));
		}
		at = Math.max(at, to);
	}
}

/** The same spans in order, those that touch as one. */
function merge(spans: Span[]): Span[] {
	const out: Span[] = [];
	for (const [at, end] of spans.sort((a, b) => a[0] - b[0])) {
		const last = out[out.length - 1];
		if (last && at <= last[1]) last[1] = Math.max(last[1], end);
		else out.push([at, end]);
	}
	return out;
}

/** What of `wanted` nothing else uses, each byte once: pieces that overlap would multiply with what's kept. */
function unused(wanted: Cut[], kept: Span[]): Cut[] {
	const merged = merge(kept);
	const out: Cut[] = [];
	const add = (c: Cut, at: number, end: number) => at < end && out.push({ at, end, fill: c.fill, bytes: c.bytes?.subarray(at - c.at, end - c.at) });
	let first = 0;
	let done = 0;
	for (const c of wanted.sort((a, b) => a.at - b.at)) {
		let at = Math.max(c.at, done);
		if (at >= c.end) continue;
		done = c.end;
		while (first < merged.length && merged[first][1] <= at) first++;
		for (let k = first; k < merged.length && merged[k][0] < c.end; k++) {
			add(c, at, merged[k][0]);
			at = Math.max(at, merged[k][1]);
		}
		add(c, at, c.end);
	}
	return out;
}

/** Everything to write over in the file from `base` to `end`. `within`: it's inside another already. */
function* scan(base: number, end: number, level: Level, within = false): Scan<Cut[]> {
	const f: File = { base, end, level, window: new Uint8Array(0), windowAt: 0, boxes: 0, items: 0, cuts: [], wanted: [], kept: [], inIndex: [], tables: [], gone: new Set(), usual: new Map() };
	const top = yield* boxesIn(f, base, end);
	for (const b of top) if (b.type === 'moov') yield* movie(f, b);
	for (const b of top) {
		if (b.type === 'moof') yield* fragment(f, b);
		else if (b.type === 'meta') yield* metaBox(f, b, true);
		else if (b.type === 'uuid' || b.type === 'udta') {
			// Beside the pictures and sound: when its length is wrong it can take them in, so it gives way to them.
			const from = f.cuts.length;
			yield* b.type === 'uuid' ? uuidBox(f, b) : userData(f, b);
			f.wanted.push(...f.cuts.splice(from));
		}
		// A photo that moves holds its clip, a file of its own.
		else if (b.type === 'mpvd' && !within) for (const c of yield* scan(b.at + b.head, b.end, level, true)) f.cuts.push(c);
	}
	const clip = top.some((b) => b.type === 'moov');
	if (!f.wanted.length && !clip) return f.cuts;
	for (const table of f.tables.splice(0)) for (const s of (yield* samplesOf(f, table)) ?? []) f.kept.push(s);
	if (clip) for (const b of top) if (b.type === 'mdat') yield* leftOver(f, b);
	// The index is never written over by what it points at, but for the part of it that holds items.
	f.inIndex.sort((a, b) => a[0] - b[0]);
	for (const b of top) {
		if (!INDEX.has(b.type)) continue;
		let at = b.at;
		for (const [from, to] of f.inIndex) {
			if (from < at || to > b.end) continue;
			f.kept.push([at, from]);
			at = to;
		}
		f.kept.push([at, b.end]);
	}
	return [...f.cuts, ...unused(f.wanted, f.kept)];
}

/** Bytes written over a cut, from `at` on. */
const over = (c: Cut, at: number, size: number): Uint8Array => c.bytes?.subarray(at - c.at, at - c.at + size) ?? new Uint8Array(size).fill(c.fill);
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The bytes with the place (or, with `all`, everything about the file) blanked, or the same array when there was nothing to blank. */
export function stripBoxes(b: Uint8Array, level: Level): Uint8Array {
	const steps = scan(0, b.length, level);
	let step = steps.next();
	while (step.done !== true) step = steps.next(b.subarray(step.value.at, step.value.at + step.value.size));
	let out = b;
	for (const c of step.value) {
		const next = over(c, c.at, c.end - c.at);
		if (same(next, b.subarray(c.at, c.end))) continue;
		if (out === b) out = b.slice();
		out.set(next, c.at);
	}
	return out;
}

/** How much is compared, and written over, at a time. */
const PIECE = 64 * 1024;

/**
 * `stripBoxes` for a file still on disk: only its index is read, and what comes back is the file's
 * own slices with the blanked parts between them. The same blob when there was nothing to blank.
 */
export async function stripBoxesIn(blob: Blob, level: Level): Promise<Blob> {
	const steps = scan(0, blob.size, level);
	const at = (from: number, size: number) => bytesOf(blob.slice(from, Math.min(blob.size, from + size)));
	let step = steps.next();
	while (step.done !== true) step = steps.next(await at(step.value.at, step.value.size));
	const cuts: Cut[] = [];
	for (const c of step.value) {
		for (let p = c.at; p < c.end; p += PIECE) {
			const size = Math.min(PIECE, c.end - p);
			if (same(over(c, p, size), await at(p, size))) continue;
			cuts.push(c);
			break;
		}
	}
	if (!cuts.length) return blob;
	const parts: BlobPart[] = [];
	let done = 0;
	for (const c of cuts.sort((a, b) => a.at - b.at)) {
		const from = Math.max(done, c.at);
		if (from > done) parts.push(blob.slice(done, from));
		for (let p = from; p < c.end; p += PIECE) parts.push(over(c, p, Math.min(PIECE, c.end - p)) as BlobPart);
		done = Math.max(done, c.end);
	}
	if (done < blob.size) parts.push(blob.slice(done));
	return new Blob(parts, { type: blob.type });
}
