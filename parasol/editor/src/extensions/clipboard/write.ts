/**
 * Writing to the system clipboard outside a copy event (a menu's Copy, a picture's PNG): the
 * richest set of types the browser takes, then fewer. Each try is a full ClipboardItem; then the
 * standard types only (a browser that refuses the editor's own type, or a picture); then
 * `writeText`; then the old `execCommand('copy')` with a copy event we fill ourselves.
 *
 * The editor's
 * own type goes as a "web " custom format, which only an async clipboard read sees; a paste event
 * gets the HTML, which carries the blocks too (blocks-type.ts), so ⌘V loses nothing either.
 */
import { BLOCKS_TYPE, htmlWithBlocks } from './blocks-type';

export type ClipboardWrite = { html?: string; text?: string; blocks?: string; image?: Blob };

const canWriteItems = () => typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.clipboard?.write;

async function tryItems(items: Record<string, Blob>): Promise<boolean> {
	if (!Object.keys(items).length) return false;
	try {
		await navigator.clipboard.write([new ClipboardItem(items)]);
		return true;
	} catch {
		return false;
	}
}

/** The tries, richest first, each a set of clipboard types. Exported for its test. */
export function writeAttempts(p: ClipboardWrite): Record<string, Blob>[] {
	const text = p.text ? new Blob([p.text], { type: 'text/plain' }) : null;
	const html = p.html ? new Blob([htmlWithBlocks(p.html, p.blocks)], { type: 'text/html' }) : null;
	const own = p.blocks ? new Blob([p.blocks], { type: `web ${BLOCKS_TYPE}` }) : null;
	const image = p.image ?? null;
	const pick = (withOwn: boolean, withImage: boolean, withHtml = true) => {
		const out: Record<string, Blob> = {};
		if (text) out['text/plain'] = text;
		if (html && withHtml) out['text/html'] = html;
		if (own && withOwn) out[`web ${BLOCKS_TYPE}`] = own;
		if (image && withImage) out[image.type] = image;
		return out;
	};
	const tries = [pick(true, true), pick(false, true), pick(true, false), pick(false, false), pick(false, false, false)];
	const seen = new Set<string>();
	return tries.filter((t) => {
		const key = Object.keys(t).sort().join('|');
		if (!key || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/** The old way: a copy command whose event we fill. Works without the async clipboard (http pages, older browsers). */
function execCopy(p: ClipboardWrite): boolean {
	if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
	let filled = false;
	const fill = (e: ClipboardEvent) => {
		if (!e.clipboardData) return;
		// Ours alone: the editor's own copy handling would write the selection over it.
		e.stopImmediatePropagation();
		e.preventDefault();
		if (p.html) e.clipboardData.setData('text/html', p.html);
		e.clipboardData.setData('text/plain', p.text ?? '');
		if (p.blocks) e.clipboardData.setData(BLOCKS_TYPE, p.blocks);
		filled = true;
	};
	document.addEventListener('copy', fill, true);
	try {
		return document.execCommand('copy') && filled;
	} catch {
		return false;
	} finally {
		document.removeEventListener('copy', fill, true);
	}
}

let writes = 0;

/**
 * Whether something has been copied since this was called: here or anywhere else on the page, or (once
 * the window has lost focus) in another app. What a write that comes late asks before it writes.
 */
export function watchCopies(): { copied: () => boolean; done: () => void } {
	const at = writes;
	let seen = false;
	const note = (): void => void (seen = true);
	const on: [EventTarget, string][] = typeof document === 'undefined' ? [] : [[document, 'copy'], [document, 'cut'], [window, 'blur']];
	for (const [target, name] of on) target.addEventListener(name, note, true);
	return {
		copied: () => seen || writes !== at,
		done: () => on.forEach(([target, name]) => target.removeEventListener(name, note, true)),
	};
}

/** Puts the payload on the system clipboard by the first route that works. False when none did. */
export async function writeClipboard(p: ClipboardWrite): Promise<boolean> {
	writes++;
	if (canWriteItems()) for (const items of writeAttempts(p)) if (await tryItems(items)) return true;
	if (p.text && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(p.text);
			return true;
		} catch {
			/* on to the last route */
		}
	}
	return execCopy(p);
}
