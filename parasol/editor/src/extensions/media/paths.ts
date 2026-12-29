/**
 * Media addresses: how a stored picture or clip becomes an address the browser loads (and back),
 * which links are video pages we can play in place, and which point straight at a clip or a picture.
 * No DOM or Svelte: the schema, Markdown and a static site build use these in Node.
 *
 * The paths are a service (core/services.ts); `setMediaPaths` sets the default.
 */
import { defaults, setDefault, type Embeds, type MediaPaths, type Playback } from '../../core/services';

export type { EmbedCard, Embeds, MediaPaths, Playback } from '../../core/services';

/**
 * Sets how a stored picture or clip becomes an address, and how a pasted copy of one of the
 * app's own pictures goes back to what is stored. By default what is stored is the address.
 * Set it with the uploader (setUploader), before a page opens. An editor's own `services.mediaPaths` wins.
 */
export const setMediaPaths = (p: MediaPaths): void => setDefault('mediaPaths', p);

/** A stored picture or clip as something the browser can load (the uploader decides what is stored). */
export function mediaUrl(src: string, paths: MediaPaths = defaults.mediaPaths): string {
	return paths.url(src);
}
/** The other way: what a pasted copy of our own picture should be stored as. */
export function mediaPath(url: string, paths: MediaPaths = defaults.mediaPaths): string {
	return paths.path(url);
}

/**
 * A video page's player address, or null if the link isn't one we can show in place: the app's
 * players first (setEmbeds), then YouTube, Vimeo and Loom.
 */
export function embedUrl(href: string, embeds: Embeds = defaults.embeds): string | null {
	return embeds.player(href);
}

/**
 * Sets the embed block's players for every editor: `player(href)` gives the player's address for
 * a link (null: not a video page), `card(href)` what its card shows before it plays. An app's own
 * players usually fall back to the known ones: `player: (h) => mine(h) ?? knownEmbedUrl(h)`.
 */
export const setEmbeds = (e: Embeds): void => setDefault('embeds', e);

/** Sets how clips and video pages behave for every editor (core/services.ts `Playback`). */
export const setPlayback = (p: Playback): void => setDefault('playback', p);

/** The player address of a YouTube, Vimeo or Loom link, or null. */
export function knownEmbedUrl(href: string): string | null {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return null;
	}
	const host = url.hostname.replace(/^(www|m)\./, '');
	const start = /^(\d+)s?$/.exec(url.searchParams.get('t') ?? url.searchParams.get('start') ?? '')?.[1];
	const yt = (id: string | undefined | null) => (id && /^[\w-]{6,}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}` : null);
	if (host === 'youtu.be') return yt(url.pathname.slice(1).split('/')[0]);
	if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
		if (url.pathname === '/watch') return yt(url.searchParams.get('v'));
		const m = /^\/(shorts|embed|live)\/([\w-]+)/.exec(url.pathname);
		return m ? yt(m[2]) : null;
	}
	if (host === 'vimeo.com') {
		const m = /^\/(\d+)/.exec(url.pathname);
		return m ? `https://player.vimeo.com/video/${m[1]}` : null;
	}
	// A Loom recording: its share page or its player address (the id is 32 hex characters).
	if (host === 'loom.com') {
		const m = /^\/(?:share|embed)\/([a-f0-9]{32})(?:\/|$)/.exec(url.pathname);
		return m ? `https://www.loom.com/embed/${m[1]}${start ? `?t=${start}` : ''}` : null;
	}
	return null;
}
/** A link straight to a clip file. */
export const isClipUrl = (href: string) => /^https?:\/\/[^?#]+\.(mp4|webm|mov)([?#].*)?$/i.test(href);
export const isPictureUrl = (href: string) => /^https?:\/\/[^?#]+\.(png|jpe?g|gif|webp|avif)([?#].*)?$/i.test(href);

defaults.embeds = { player: knownEmbedUrl };

/**
 * Whether Delete can move the picture at `src` to the app's trash: the app gives `trash`, and
 * `src` is one of its own files (a path), not a web, data or blob address, which only leave the page.
 */
export function canTrash(src: string, paths: MediaPaths = defaults.mediaPaths): boolean {
	return !!paths.trash && !!src.trim() && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src.trim());
}
