/**
 * Object URLs for pictures an app keeps as files (an IndexedDB or OPFS store, a desktop app's
 * media folder), given through `services.mediaPaths.blob`. Each stored picture gets one URL, shared
 * by every view showing it and counted: when the last view lets go, the URL is revoked after a
 * grace period, so a picture that is redrawn (undo, a move, a re-render) reuses its URL instead of
 * loading again.
 *
 * The bytes come from the app, and the app's files can come from anyone, so every URL is made
 * from `showFile`'s retyped copy (@parasolui/uploads/show), never the blob as given: a picture or
 * clip keeps its real type, an SVG is cleaned, and a page or a script is typed so it runs nothing,
 * even opened in a tab of its own (a blob URL has the app's origin).
 */
import { showFile } from '@parasolui/uploads/show';

/** How long an unused URL is kept before it is revoked. */
export const RELEASE_GRACE_MS = 1200;

type Held = { url: Promise<string>; count: number; timer: ReturnType<typeof setTimeout> | null };
const held = new Map<string, Held>();

/**
 * The object URL for `key` (the file's path, whose extension tells recordings apart), made from
 * `load()` the first time, through `showFile`; release it with `releaseObjectUrl`.
 */
export function holdObjectUrl(key: string, load: () => Promise<Blob>): Promise<string> {
	let h = held.get(key);
	if (!h) {
		h = { url: load().then(async (blob) => URL.createObjectURL((await showFile(blob, key)).blob)), count: 0, timer: null };
		held.set(key, h);
		// A load that fails is forgotten, so the next view tries again.
		h.url.catch(() => held.get(key) === h && held.delete(key));
	}
	if (h.timer) clearTimeout(h.timer);
	h.timer = null;
	h.count++;
	return h.url;
}

/** Lets go of `key`'s URL; the last one out revokes it after the grace period. */
export function releaseObjectUrl(key: string, grace = RELEASE_GRACE_MS): void {
	const h = held.get(key);
	if (!h || h.count === 0) return;
	if (--h.count > 0) return;
	h.timer = setTimeout(() => {
		if (held.get(key) !== h || h.count > 0) return;
		held.delete(key);
		h.url.then((url) => URL.revokeObjectURL(url), () => {});
	}, grace);
}

/** How many views hold `key`'s URL (for tests). */
export const objectUrlCount = (key: string): number => held.get(key)?.count ?? 0;
