/**
 * Pictures copy as pictures. A copy event can only write text, so a copy holding pictures first
 * writes its addresses (clipboard.ts), and then, once the pictures are fetched, writes again: the
 * HTML with each picture as data (so an app that can't reach our media, or isn't signed in, still
 * gets it), and a lone picture also as a PNG, which image apps and chat boxes paste.
 * `data-src` keeps the stored path, so a paste back into the editor stores the same picture.
 *
 * A later copy wins: the second write is skipped if anything else was copied meanwhile.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { defaults, type MediaPaths } from '../../core/services';
import type { ClipboardPayload } from './clipboard';
import { absolute, escapeAttr } from './html';
import { watchCopies, writeClipboard } from './write';

const isPicture = (node: PMNode) => node.type.name === 'image';

/** The pictures in the blocks, all the way down. */
function pictures(nodes: readonly PMNode[]): PMNode[] {
	const out: PMNode[] = [];
	for (const node of nodes) node.descendants((n) => void (isPicture(n) && out.push(n)));
	return [...nodes.filter(isPicture), ...out];
}

export const hasPictures = (nodes: readonly PMNode[]): boolean => pictures(nodes).length > 0;

function dataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

/** A picture as a PNG, the one picture type every browser's clipboard takes. */
async function png(blob: Blob): Promise<Blob | null> {
	if (blob.type === 'image/png') return blob;
	if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
	try {
		const bitmap = await createImageBitmap(blob);
		const canvas = document.createElement('canvas');
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
		return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
	} catch {
		return null;
	}
}

/** Writes the copy again with its pictures as data (and a lone picture as a PNG). False when it couldn't. */
export async function copyPictures(nodes: readonly PMNode[], payload: ClipboardPayload, paths: MediaPaths = defaults.mediaPaths): Promise<boolean> {
	if (typeof fetch !== 'function' || typeof ClipboardItem === 'undefined') return false;
	const later = watchCopies();
	let html = payload.html;
	let image: Blob | undefined;
	const lone = nodes.length === 1 && isPicture(nodes[0]);
	for (const node of pictures(nodes)) {
		const url = absolute(String(node.attrs.src));
		try {
			// Read as the page loads it, through the editor's own paths.
			const res = await fetch(paths.url(String(node.attrs.src)), { referrerPolicy: 'no-referrer' });
			if (!res.ok) continue;
			const blob = await res.blob();
			if (!blob.type.startsWith('image/')) continue;
			html = html.split(`src="${escapeAttr(url)}"`).join(`src="${escapeAttr(await dataUrl(blob))}"`);
			if (lone) image = (await png(blob)) ?? undefined;
		} catch {
			/* that picture keeps its address */
		}
	}
	later.done();
	if (later.copied() || (html === payload.html && !image)) return false;
	return writeClipboard({ html, text: payload.text, blocks: payload.blocks, image });
}
