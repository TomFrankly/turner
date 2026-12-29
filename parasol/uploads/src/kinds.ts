/**
 * Kinds of file an upload point takes. A drop zone names the kinds it wants ("image", "svg") and
 * every other file is turned away, whatever its name or reported type says.
 *
 * Apps add their own kinds (a document format that is a zip, say) with an object of the same shape.
 */
import type { SniffedType } from './sniff';

/** Sizes in the units Finder and the Files app show: 1 MB is 1,000,000 bytes, so a limit reads as round as it is. */
const MB = 1000 * 1000;
const GB = 1000 * MB;

export type UploadKind = {
	/** A short id: 'image', 'svg', 'sketch'. */
	id: string;
	/** What a message calls files of this kind, in the plural: "Images", "SVGs". */
	label?: string;
	/** The real types (from the bytes) this kind takes. */
	types: readonly SniffedType[];
	/**
	 * When set, the file's extension must also be one of these. For formats that share a type
	 * (a `.docx` and a `.zip` are both zips; Markdown and CSV are both text).
	 */
	extensions?: readonly string[];
	/** The largest file this kind takes, in bytes. */
	maxBytes: number;
	/** What a file picker shows: MIME types and `.ext`s. Defaults to `types` and `extensions`. */
	accept?: readonly string[];
};

export const KINDS = {
	/** Pictures a browser can draw: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO. Not SVG (its own kind). */
	image: { id: 'image', label: 'Images', types: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/x-icon'], maxBytes: 50 * MB, accept: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/x-icon'] },
	svg: { id: 'svg', label: 'SVGs', types: ['image/svg+xml'], maxBytes: 5 * MB, accept: ['image/svg+xml', '.svg'] },
	psd: { id: 'psd', label: 'PSDs', types: ['image/vnd.adobe.photoshop'], maxBytes: 500 * MB, accept: ['.psd', 'image/vnd.adobe.photoshop'] },
	pdf: { id: 'pdf', label: 'PDFs', types: ['application/pdf'], maxBytes: 200 * MB, accept: ['application/pdf'] },
	video: { id: 'video', label: 'Videos', types: ['video/mp4', 'video/quicktime', 'video/webm'], maxBytes: 2 * GB, accept: ['video/mp4', 'video/quicktime', 'video/webm'] },
	audio: { id: 'audio', label: 'Audio files', types: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/mp4'], maxBytes: 500 * MB, accept: ['audio/*'] },
	font: { id: 'font', label: 'Fonts', types: ['font/woff', 'font/woff2', 'font/ttf', 'font/otf'], maxBytes: 20 * MB, accept: ['.woff', '.woff2', '.ttf', '.otf'] },
	json: { id: 'json', label: 'JSON files', types: ['application/json', 'text/plain'], extensions: ['json'], maxBytes: 20 * MB, accept: ['application/json', '.json'] },
	text: { id: 'text', label: 'Text files', types: ['text/plain', 'application/json'], extensions: ['txt', 'md', 'markdown', 'csv', 'tsv'], maxBytes: 10 * MB, accept: ['text/plain', 'text/markdown', 'text/csv', '.txt', '.md', '.csv', '.tsv'] },
	zip: { id: 'zip', label: 'Zip files', types: ['application/zip'], extensions: ['zip'], maxBytes: 2 * GB, accept: ['application/zip', '.zip'] },
	/**
	 * Recordings whose extension is more exact than their bytes (an `.m4a` is often an MP4 inside,
	 * an `.opus` an Ogg, a `.mkv` reads as WebM): checked like audio and video, and they keep their
	 * own extension.
	 */
	recording: { id: 'recording', label: 'Recordings', types: ['audio/mp4', 'video/mp4', 'audio/ogg', 'video/webm'], extensions: ['m4a', 'm4b', 'opus', 'oga', 'ogv', 'weba', 'mkv'], maxBytes: 2 * GB, accept: ['.m4a', '.m4b', '.opus', '.oga', '.ogv', '.weba', '.mkv'] },
	/** Documents that are zips inside: office files, e-books, design files. */
	document: {
		id: 'document',
		label: 'Documents',
		types: ['application/zip'],
		extensions: ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'pages', 'numbers', 'key', 'sketch', 'fig', 'xd'],
		maxBytes: 2 * GB,
		accept: ['.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.epub', '.pages', '.numbers', '.key', '.sketch', '.fig', '.xd']
	},
	/**
	 * Photos a browser may not draw (iPhone photos, scans). A HEIC's location goes like a JPEG's; a
	 * TIFF is kept as it came, and can still say where it was made.
	 */
	photo: { id: 'photo', label: 'Photos', types: ['image/heic', 'image/tiff'], maxBytes: 100 * MB, accept: ['image/heic', 'image/heif', 'image/tiff', '.heic', '.heif', '.tif', '.tiff'] },
	/** Text beyond `text`: code, logs, subtitles, a page's source. Kept as plain text, never as a page. */
	source: {
		id: 'source',
		label: 'Text files',
		types: ['text/plain', 'application/json'],
		extensions: ['log', 'html', 'htm', 'xhtml', 'xml', 'css', 'js', 'mjs', 'ts', 'py', 'rb', 'sh', 'yaml', 'yml', 'toml', 'ini', 'csv', 'tsv', 'srt', 'vtt', 'tex', 'rtf'],
		maxBytes: 20 * MB
	}
} as const satisfies Record<string, UploadKind>;

export type KindName = keyof typeof KINDS;

/** A kind by name, or the kind itself. */
export const kindOf = (k: KindName | UploadKind): UploadKind => (typeof k === 'string' ? KINDS[k] : k);

/** The lower-case extension of a file name ('' when there is none). */
export function extensionOf(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? '';
	const dot = base.lastIndexOf('.');
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** The first kind that takes a file of this real type and name, or null. */
export function matchKind(kinds: readonly (KindName | UploadKind)[], type: SniffedType, name: string): UploadKind | null {
	const ext = extensionOf(name);
	for (const k of kinds.map(kindOf)) {
		if (!k.types.includes(type)) continue;
		if (k.extensions && !k.extensions.includes(ext)) continue;
		return k;
	}
	return null;
}

/** A file input's `accept` for these kinds. */
export function acceptOf(kinds: readonly (KindName | UploadKind)[]): string {
	const all = kinds.map(kindOf).flatMap((k) => k.accept ?? [...k.types, ...(k.extensions ?? []).map((e) => `.${e}`)]);
	return [...new Set(all)].join(',');
}

const SIZE_UNITS = ['KB', 'MB', 'GB', 'TB'] as const;

/**
 * A size as Finder shows it: "Zero bytes", "1 byte", "15 bytes", "840 KB", "2.4 MB", "1.23 GB".
 * 1 KB is 1,000 bytes; KB are whole, MB have one decimal and GB and up two, without trailing
 * zeros ("2 GB"). A size that rounds to 1,000 of a unit is shown in the next ("1 MB", not "1000 KB").
 */
export function formatBytes(bytes: number): string {
	const n = Math.max(0, Math.round(bytes));
	if (n === 0) return 'Zero bytes';
	if (n < 1000) return n === 1 ? '1 byte' : `${n} bytes`;
	let value = n / 1000;
	for (let unit = 0; ; unit++) {
		const digits = Math.min(unit, 2);
		const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
		if (rounded < 1000 || unit === SIZE_UNITS.length - 1) return `${rounded.toLocaleString('en-US', { maximumFractionDigits: digits })} ${SIZE_UNITS[unit]}`;
		value /= 1000;
	}
}
