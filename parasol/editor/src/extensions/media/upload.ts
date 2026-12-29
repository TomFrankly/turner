/**
 * Pictures and clips: paste one, drop one, or pick a file. The file goes to the editor's uploader
 * (its `services.uploads`, or the default set with setUploader), which answers with what the
 * document stores. The app's uploader gets the file already cleaned, unless it asks for it `raw`.
 * While a file is on its way a placeholder marks where it will land, so typing meanwhile doesn't
 * move it.
 *
 * Files are taken before any other paste handler.
 */
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { servicesOf } from '../../core/runtime';
import { afterBlock, underTable } from '../../model/blocks';
import { defaults, resolveServices, setDefault, type Uploader, type Uploads } from '../../core/services';

export type { Uploader } from '../../core/services';

const TYPE_BY_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
/** What the file picker offers. */
export const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml,video/mp4,video/webm,video/quicktime,.mov,.m4v';

/** A file's type as the server knows it, or null if it's something we don't keep. */
export function mediaType(file: File): string | null {
	const byExt = TYPE_BY_EXT[file.name.split('.').pop()?.toLowerCase() ?? ''];
	const known = Object.values(TYPE_BY_EXT);
	return known.includes(file.type) ? file.type : (byExt ?? null);
}

/**
 * By default a file is kept in the document itself, as a data URL: fine for a demo, heavy for big
 * clips. Apps set their own. It's checked and cleaned first (an SVG's scripts, a photo's location):
 * whoever the document is shared with gets the file too.
 */
const dataUrl: Uploader = async (file) => {
	const { cleanFile } = await import('@parasolui/uploads/take');
	const clean = await cleanFile(file, file.name, { kinds: ['image', 'svg', 'video'], others: 'keep' });
	if (!(clean instanceof File)) throw new Error(clean.message);
	return new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(String(r.result));
		r.onerror = () => reject(new Error(`Couldn't read ${file.name || 'the file'}`));
		r.readAsDataURL(clean);
	});
};

// Raw: it does its own, stricter check.
defaults.uploads = { upload: dataUrl, raw: true };

/**
 * Sets where pictures and clips go (an app's server, a store), for every editor not given its own
 * `services.uploads`. `options` are the same as there: `metadata: 'keep'` leaves a photo's location in,
 * and `raw` gives the uploader each file as it was dropped.
 */
export const setUploader = (u: Uploader, options: Pick<Uploads, 'metadata' | 'raw'> = {}): void => setDefault('uploads', { ...options, upload: u });

const notMedia = (file: File) => new Error(`${file.name || 'That file'} isn't an image or a clip this can keep (png, jpg, gif, webp, avif, svg, mp4, webm, mov)`);

/** A file as the app's uploader gets it: checked and cleaned. Rejects with a sentence to show. */
async function cleaned(file: File, metadata: Uploads['metadata']): Promise<File> {
	const code = await import('@parasolui/uploads/any').catch((): null => null);
	// Never kept unchecked: a photo's location would go with it.
	if (!code) throw new Error(`${file.name || 'The file'} couldn’t be checked, so it wasn’t added. Try again.`);
	const clean = await code.cleanAny(file, file.name, { metadata });
	if (!(clean instanceof File)) throw new Error(clean.message);
	return clean;
}

/** A kept file: the one the uploader got, and what it answered. */
type Kept = { file: File; type: string; src: string };

/** `clean`: the file, checked and cleaned. */
async function keep(file: File, keeper: Uploads, clean = () => cleaned(file, keeper.metadata)): Promise<Kept> {
	if (!mediaType(file) && !keeper.files) throw notMedia(file);
	const given = keeper.raw ? file : await clean();
	const type = mediaType(given) ?? (given.type || 'application/octet-stream');
	// Named as a picture, and really something else.
	if (!keeper.files && !/^(image|video)\//.test(type)) throw notMedia(file);
	return { file: given, type, src: await keeper.upload(given, type) };
}

/** Keeps a file, and resolves to what the document stores. Rejects with a sentence to show. */
export const upload = async (file: File, uploads?: Uploads): Promise<string> => (await keep(file, uploads ?? resolveServices().uploads)).src;

/** A file on its way: where it will land, and its "Saving …" marker. */
type Place = { id: object; pos: number; el: HTMLElement | null };
type Pending = { add: { id: object; pos: number; label: string | null } } | { remove: { id: object } } | { after: { pos: number; end: number } };
type Places = { places: Place[]; shown: DecorationSet };
const pendingKey = new PluginKey<Places>('editor-uploads');

/**
 * The "Saving …" markers, kept in place as the document changes around them. A place is a position
 * carried through every change, so when what was around it is moved, deleted or replaced, the file
 * still lands beside where that was.
 */
export function pendingPlugin(): Plugin {
	return new Plugin<Places>({
		key: pendingKey,
		state: {
			init: () => ({ places: [], shown: DecorationSet.empty }),
			apply(tr, was) {
				const action = tr.getMeta(pendingKey) as Pending | undefined;
				if (!action && (!tr.docChanged || !was.places.length)) return was;
				let places = was.places.map((p) => {
					// Files still on their way to the place one just took: they go after it, not away with the line it replaced.
					const pos = action && 'after' in action && p.pos === action.after.pos ? action.after.end : tr.mapping.map(p.pos, -1);
					return { ...p, pos: Math.min(pos, tr.doc.content.size) };
				});
				if (action && 'add' in action) {
					const el = action.add.label === null ? null : document.createElement('div');
					if (el) {
						el.className = 'ref-uploading';
						el.textContent = action.add.label;
					}
					places = [...places, { id: action.add.id, pos: action.add.pos, el }];
				} else if (action && 'remove' in action) places = places.filter((p) => p.id !== action.remove.id);
				const shown = DecorationSet.create(tr.doc, places.flatMap((p) => (p.el ? [Decoration.widget(afterBlock(tr.doc.resolve(p.pos)), p.el, { id: p.id, side: -1 })] : [])));
				return { places, shown };
			},
		},
		props: { decorations: (state) => pendingKey.getState(state)?.shown },
	});
}

/**
 * Holds a place while something is read or chosen, with nothing shown there. The function it gives
 * says where that place is now, and lets it go; null when its page was closed or another one opened.
 */
export function holdPlace(view: EditorView, pos: number): () => number | null {
	const id = {};
	const places = () => (view.isDestroyed ? undefined : pendingKey.getState(view.state)?.places);
	if (!places()) return () => (view.isDestroyed ? null : Math.min(pos, view.state.doc.content.size));
	view.dispatch(view.state.tr.setMeta(pendingKey, { add: { id, pos, label: null } } satisfies Pending).setMeta('addToHistory', false));
	return () => {
		const found = places()?.find((p) => p.id === id);
		if (!found) return null;
		view.dispatch(view.state.tr.setMeta(pendingKey, { remove: { id } } satisfies Pending).setMeta('addToHistory', false));
		return found.pos;
	};
}

/** The block for a kept file. `media`: it was dropped as a picture or a clip, by its name or type. */
const nodeFor = (view: EditorView, { file, type, src }: Kept, media: boolean): Node => {
	const { nodes, marks } = view.state.schema;
	if (!media || !/^(image|video)\//.test(type)) {
		// Another kept file (Uploads.files): the app's own block for it, or a line linking to it, named after it.
		const own = servicesOf(view.state).uploads.fileNode?.(file, src, view.state.schema);
		if (own) return own;
		const name = file.name || 'File';
		return nodes.paragraph.create(null, marks.link ? view.state.schema.text(name, [marks.link.create({ href: src })]) : view.state.schema.text(name));
	}
	return type.startsWith('video/') ? nodes.video.create({ src }) : nodes.image.create({ src, alt: file.name.replace(/\.[^.]+$/, '') });
};

/**
 * Keeps each file and puts it in the document: at `pos` (a drop), or where the caret is.
 * `onerror` hears about a file that couldn't be kept.
 */
export function insertFiles(view: EditorView, files: File[], pos: number | null, onerror: (message: string) => void): void {
	const uploads = servicesOf(view.state).uploads;
	// Several files land in the order they were picked, however long each takes.
	let before: Promise<void> = Promise.resolve();
	// They're cleaned one at a time, so a folder of photos isn't all in memory at once.
	let turn: Promise<unknown> = Promise.resolve();
	for (const file of files) {
		if (!mediaType(file) && !uploads.files) {
			onerror(`${file.name || 'That file'} isn't an image or a clip this can keep`);
			continue;
		}
		const id = {};
		// A marker at the end of the caret's block (or at the drop point) holds the place.
		const { $from } = view.state.selection;
		const at = pos ?? afterBlock($from);
		const inCell = pos === null && /cell$/.test($from.node(-1)?.type.spec.tableRole ?? '');
		view.dispatch(view.state.tr.setMeta(pendingKey, { add: { id, pos: at, label: `Saving ${file.name || 'file'}…` } } satisfies Pending).setMeta('addToHistory', false));
		const kept = keep(file, uploads, () => {
			const mine = turn.then(() => cleaned(file, uploads.metadata));
			turn = mine.catch(() => {});
			return mine;
		});
		kept.catch(() => {}); // it is heard below, on the file's turn
		before = before.then(() => kept).then(
			(kept) => {
				const found = view.isDestroyed ? undefined : pendingKey.getState(view.state)?.places.find((p) => p.id === id);
				if (!found) {
					// The page was closed, or another one opened in its place.
					onerror(`${file.name || 'The file'} was saved after its page was closed, so it isn’t on the page.`);
					uploads.unplaced?.(kept.file, kept.src);
					return;
				}
				const node = nodeFor(view, kept, !!mediaType(file));
				view.dispatch(view.state.tr.setMeta(pendingKey, { remove: { id } } satisfies Pending));
				const at = afterBlock(view.state.doc.resolve(found.pos));
				// Pasted or dropped on an empty line: the picture takes the line's place.
				const before = view.state.doc.resolve(at).nodeBefore;
				const emptyLine = !!before && before.isTextblock && before.content.size === 0 && !before.type.spec.code;
				insertBlocksAt(view, emptyLine ? at - before.nodeSize : at, at, node, found.pos);
				if (inCell) onerror(underTable(node.type.name === 'image'));
			},
			(e: Error) => {
				if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(pendingKey, { remove: { id } } satisfies Pending).setMeta('addToHistory', false));
				onerror(e.message);
			},
		);
	}
}

function insertBlocksAt(view: EditorView, from: number, to: number, node: Node, place: number) {
	const atEnd = to >= view.state.doc.content.size;
	// Always leave a line to type on under a picture or a clip at the end.
	const after = { pos: place, end: from + node.nodeSize };
	view.dispatch(view.state.tr.replaceWith(from, to, atEnd ? [node, view.state.schema.nodes.paragraph.create()] : [node]).setMeta(pendingKey, { after } satisfies Pending).scrollIntoView());
}

/** The files in a paste or a drop; `onerror` hears about each empty one, which nothing would show. */
function filesOf(data: DataTransfer | null, onerror: (message: string) => void): File[] {
	const all = [...(data?.files ?? [])];
	for (const f of all) if (!f.size) onerror(`${f.name || 'That file'} is empty, so it wasn’t added.`);
	return all.filter((f) => f.size > 0);
}

/** Whether HTML says anything besides its pictures. */
function htmlHasText(html: string): boolean {
	if (!html) return false;
	const doc = document.implementation.createHTMLDocument('');
	doc.body.innerHTML = html;
	for (const el of doc.body.querySelectorAll('style, script, title')) el.remove();
	return !!doc.body.textContent?.trim();
}

/** Pasted and dropped files, taken before any other handler but the HTML cleaning and picture-only HTML sees the paste. */
export function filesHandlers(onerror: (message: string) => void) {
	return {
		handlePaste(view: EditorView, event: ClipboardEvent) {
			const files = filesOf(event.clipboardData, onerror);
			if (!files.length) return false;
			// A copied spreadsheet or document comes with a picture of itself; its text is the better paste.
			if (!files.some((f) => mediaType(f)?.startsWith('video/')) && htmlHasText(event.clipboardData?.getData('text/html') ?? '')) return false;
			event.preventDefault();
			insertFiles(view, files, null, onerror);
			return true;
		},
		handleDrop(view: EditorView, event: DragEvent, _slice: unknown, moved: boolean) {
			if (moved) return false;
			const files = filesOf(event.dataTransfer, onerror);
			if (!files.length) return false;
			event.preventDefault();
			const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
			const $hit = hit ? view.state.doc.resolve(hit.pos) : null;
			// Between blocks: after the block the pointer is in.
			insertFiles(view, files, $hit ? afterBlock($hit) : null, onerror);
			return true;
		},
	};
}

/** Takes pasted and dropped files before any other handler sees the paste (the old media.ts export). */
export function buildMediaPlugins(onerror: (message: string) => void): Plugin[] {
	return [pendingPlugin(), new Plugin({ props: filesHandlers(onerror) })];
}
