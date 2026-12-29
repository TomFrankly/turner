/** What a file's name says it is, a safe name for it, and how one that's turned away is reported. */
import { extensionOf } from './kinds';
import { plainName } from './names';
import { ALIASES, EXTENSION, type SniffedType } from './sniff';

/**
 * Extensions that say what a file is, and the types its bytes may then be: a `.png` must be a
 * PNG. Built from each type's usual extension and its other names, plus the documents that are
 * zips inside.
 */
export const CLAIMS: ReadonlyMap<string, readonly SniffedType[]> = (() => {
	const map = new Map<string, SniffedType[]>();
	const add = (ext: string, type: SniffedType) => map.set(ext, [...(map.get(ext) ?? []), type]);
	for (const [type, ext] of Object.entries(EXTENSION) as [SniffedType, string][]) {
		if (type === 'text/plain') continue;
		add(ext, type);
		for (const alias of ALIASES[type] ?? []) add(alias, type);
	}
	add('json', 'text/plain');
	for (const ext of ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'pages', 'numbers', 'key', 'sketch', 'fig', 'xd']) add(ext, 'application/zip');
	return map;
})();

/** What a claimed extension is called in a message, with its article: "a PNG", "an MP3". */
export function claimLabel(ext: string): string {
	const label = ext === 'jpg' || ext === 'jpe' || ext === 'jfif' ? 'JPEG' : ext.toUpperCase();
	// Said letter by letter: "an" before a letter whose name starts with a vowel sound.
	return `${/^[AEFHILMNORSX]/.test(label) ? 'an' : 'a'} ${label}`;
}

export type RejectReason = 'type' | 'size' | 'count' | 'empty' | 'unsafe' | 'unreadable';
export type Rejection = { name: string; reason: RejectReason; message: string };
export const reject = (name: string, reason: RejectReason, message: string): Rejection => ({ name, reason, message });

/** The names plain text goes by: `.txt`, `.md`, `.csv`, … */
export const TEXT_NAMES: ReadonlySet<string> = new Set([EXTENSION['text/plain'], ...(ALIASES['text/plain'] ?? [])]);
const TEXT_TYPES: Record<string, string> = { md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values' };
export const textType = (name: string) => TEXT_TYPES[extensionOf(name)] ?? 'text/plain';

/** Same-kind extensions a file may keep, by a type's usual extension (a `.jpeg` needn't become `.jpg`, nor a `.m4a` `.mp4`). */
const SAME_KIND: Record<string, readonly string[]> = Object.fromEntries((Object.entries(EXTENSION) as [SniffedType, string][]).map(([type, ext]) => [ext, ALIASES[type] ?? []]));

/**
 * A name safe to show and save: no folders, control characters or characters file systems
 * refuse, at most 120 characters, and (when `ext` is given) the extension of what the file is.
 */
export function safeName(name: string, ext: string | null): string {
	const base = plainName(name.split(/[\\/]/).pop() ?? '')
		.replace(/[<>:"|?*]/g, '')
		.replace(/^[\s.]+|[\s.]+$/g, '');
	const said = extensionOf(base);
	// Past this it isn't an extension but the end of a long name.
	const current = said.length <= 16 ? said : '';
	let stem = current ? base.slice(0, -(current.length + 1)) : base;
	// The cut can land inside an emoji: its half goes too.
	stem = plainName(stem.slice(0, 100)) || 'file';
	const keep = !ext || current === ext || (SAME_KIND[ext] ?? []).includes(current);
	const finalExt = keep ? current : ext;
	return finalExt ? `${stem}.${finalExt}` : stem;
}
