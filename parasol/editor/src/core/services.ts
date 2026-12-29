/**
 * Services: what the app gives an editor (where files go, how stored media becomes an address,
 * the things `@` finds, later pages and comments). `createEditor({ services })` sets them per
 * editor; anything it leaves out falls back to the global defaults, which the old setters
 * (`setUploader`, `setMediaPaths`, `setMentionSource`) still set, read at the moment they're used.
 *
 * New in the restructure. The defaults are the old ones from media.ts, schema.ts and
 * mention-core.ts. No DOM is touched until a default uploader runs, so this loads in Node.
 */
import type { Node, Schema } from 'prosemirror-model';
import type { OpenRequest, PagesService } from '@parasolui/tree';
export type { PageInfo, PagesService } from '@parasolui/tree';

/**
 * Where a file is kept: given the file and its type, resolves to what the document stores (a path or URL).
 * The file has been cleaned (`cleanAny`, @parasolui/uploads): `type` is read from its bytes, an SVG has
 * lost its scripts, and a photo or a clip where it was made. What to refuse (a size, a kind) is the app's
 * to say: a rejection's message is shown. With `raw`, it gets the file as it was dropped.
 */
export type Uploader = (file: File, type: string) => Promise<string>;

export interface Uploads {
	upload: Uploader;
	/**
	 * What a photo or a clip says about itself that goes before `upload` gets it: where it was made
	 * (`location`, the default), everything but what drawing it needs (`all`), or nothing (`keep`), for
	 * a photo map say. Anyone who can open the file can then read where it was made.
	 */
	metadata?: 'location' | 'all' | 'keep';
	/** `upload` gets each file as it was dropped, unchecked, typed as its name or the browser says. For an app that checks files itself. */
	raw?: boolean;
	/** Takes the files out of a paste, a drop or a blob the editor was given, by `rule`. */
	take?(source: Event | Blob, rule?: string): File[];
	/** What the file picker offers. */
	accept?: string;
	/**
	 * Any other file dropped or pasted (a PDF, a spreadsheet) is kept too, with its own type, and
	 * put in the document as a link to it, named after the file, as Obsidian and Notion keep files.
	 * Without it, only pictures and clips are taken and anything else is refused.
	 */
	files?: boolean;
	/**
	 * With `files`: the block such a file goes in as (an app's own PDF viewer block), or null for
	 * the link. Given the file, what `upload` answered, and the document's schema.
	 */
	fileNode?: (file: File, src: string, schema: Schema) => Node | null;
	/**
	 * A file was kept, but the page it was for is closed or another page is open, so nothing points at
	 * it: `src` is what `upload` answered. For an app to put it on that page itself, or say so; the
	 * editor's `onerror` hears about it either way.
	 */
	unplaced?: (file: File, src: string) => void;
	/**
	 * The app's own media chooser (a media library): asked for a picture or a clip by the `/` menu and
	 * PageEditor's `pick()` before the file picker. Resolves to what the document stores (a path or
	 * URL, already kept), or null when the person cancels. Without it, the file picker opens.
	 */
	choose?(kind: MediaKind): Promise<string | ChosenMedia | null>;
}

/** What a media chooser can be asked for. */
export type MediaKind = 'image' | 'video';
/** A chosen picture or clip: where it is kept, and its alt text. */
export type ChosenMedia = { src: string; alt?: string };

/** How stored pictures and clips map to addresses the browser loads, and back (setMediaPaths). */
export type MediaPaths = {
	url: (src: string) => string;
	path: (url: string) => string;
	/**
	 * A picture the app keeps as a file (IndexedDB, OPFS, a desktop media folder): its bytes, or
	 * null to load `url(src)` as usual. Shown through a shared, counted object URL (media/object-urls.ts).
	 */
	blob?: (src: string) => Promise<Blob> | null;
	/**
	 * A picture's copies at other widths, as an `img` `srcset` with `w` descriptors
	 * (`/m/a-650.jpg 650w, /m/a-1300.jpg 1300w`), or null: the browser loads the one as wide as the
	 * picture is shown. Without it, `url(src)` is the only one.
	 */
	srcset?: (src: string) => string | null;
	/**
	 * A picture's own width and height in pixels, when the app knows them (its media library), or
	 * null: its space is kept before it loads, so the text under it doesn't move. Without
	 * it, a width and height in the picture's attribute block (`{width=800 height=600}`) are used.
	 */
	size?: (src: string) => { width: number; height: number } | null;
	/**
	 * The address a picture's Download and Copy image read (its original file), when `url(src)`
	 * loads a smaller copy for the page. Without it, they read the picture as it is shown (its
	 * `blob` URL, or `url(src)`).
	 */
	original?: (src: string) => string;
	/**
	 * Moves a picture's file to the app's trash, where it can be put back: a picture's Delete in
	 * its bar's ⋯ menu and its right-click menu, for a picture kept at a path (never a web, data or
	 * blob address). Resolves false when the file wasn't moved (not one of the app's files, or the
	 * person said no), and the picture stays. Without it, Delete only takes the picture out of the
	 * page; Backspace and the Delete key always do only that.
	 */
	trash?: (src: string) => Promise<boolean>;
};

/** One row of the `@` menu. */
export type MentionHit = {
	id: string;
	/** What the chip and the menu call it. */
	label: string;
	/** The menu's heading it sits under ("Date", "Tile", …). */
	group: string;
	/** A Lucide icon name (`lucide:calendar`). */
	icon?: string;
	/** Shown on the right of the row (a date's day, a thing's kind). */
	hint?: string;
	/** The thing's address: with the source's `links`, picking it puts a link to it here instead of a chip. */
	href?: string;
};
/**
 * What a chip shows for its id: its name now, an icon, a tooltip; null when the thing is gone. The
 * icon is an icon name (`lucide:calendar`), or the thing's own icon (a page's: an emoji, an icon
 * value or a picture, as @parasolui/ui/icon-value's IconValue), drawn by the kit's Icon.
 */
export type MentionInfo = { label: string; icon?: string | MentionIcon; tip?: string };
/** A thing's own icon as a value (@parasolui/ui/icon-value's IconValue, by shape). */
export type MentionIcon = { type: 'icon'; name: string; color?: string } | { type: 'emoji'; emoji: string; label?: string } | { type: 'picture'; src: string; title?: string };

/** The app's things: how to find, name and open them. Dates are handled by the mention extension, before it's asked. */
export interface MentionSource {
	/**
	 * The things for what's typed after `@` (or `[[`). It may read reactive state (a Svelte `$state`
	 * the app fills from its server): the menu asks again when that changes.
	 */
	search(query: string): MentionHit[];
	get(id: string): MentionInfo | null;
	/**
	 * What a chip shows when `get` finds nothing (the thing was deleted, or the viewer can't see it),
	 * as Notion's "No access". Default: the name the mention was made with, marked gone.
	 */
	missing?(id: string, made: string): MentionInfo;
	/** Goes to the thing (a click on its chip): `how` says how the click asked, a new tab (⌘-click, a middle-click) or a peek (⌥-click). */
	open?(id: string, how?: OpenRequest): void;
	/**
	 * Whether the `@` menu offers dates (Today, Now, Tomorrow, a typed date) above the app's things.
	 * Default true; false for an editor whose text leaves the app, where a date chip means nothing.
	 */
	dates?: boolean;
	/**
	 * Picking one of the app's things puts an ordinary link to it (its `label` linked to its `href`,
	 * `[Title](/post)` in Markdown) instead of a mention chip: for pages published to the web, where
	 * a chip means nothing. A hit with no `href`, and a date, is still a chip. Default false.
	 */
	links?: boolean;
}

/**
 * The app's pages (`@parasolui/tree`'s `pagesService(tree)` makes one): what a page block draws (title,
 * icon, live with `watch`), and how the editor tells the tree about its page blocks (make, trash,
 * restore, move, place). The tree owns the structure; the editor only reports. A type import, so
 * the editor carries none of the tree's code.
 */
export type PageSource = PagesService;

/** Comments on a page's text (a typed slot: comments aren't built yet). */
export interface CommentStore {
	list(): { id: string; text: string }[];
	add?(text: string): string;
}

/**
 * Video pages played in place (the embed block): which links are one, and the player each loads.
 * The default knows YouTube, Vimeo and Loom (media/paths.ts `knownEmbedUrl`); an app adds its own
 * players (a company video host, a stand-in for tests) by passing `player`, and may answer the
 * card's details itself (`card`) instead of the defaults (YouTube's thumbnail, the provider's name).
 */
export interface Embeds {
	/** The player's address for a link, or null when the link isn't a video page this plays. */
	player(href: string): string | null;
	/** What the embed's card shows before its player loads, or null for the defaults. */
	card?(href: string): EmbedCard | null;
}
/** An embed's card: its poster picture, its title, who serves it. Any left out comes from the block or the defaults. */
export type EmbedCard = { poster?: string | null; title?: string | null; provider?: string | null };

/**
 * How clips and video pages behave once they're on the page. Every option is off by default, which
 * is how the editor has always behaved; an app with many players on a page turns them on
 * (docs/fast-apps.md "Media" has the numbers).
 */
export interface Playback {
	/** A clip or a video page someone started is paused once it is more than two screens away (a video page through its player's own pause command, YouTube's iframe API). Default false. */
	pauseOffscreen?: boolean;
	/**
	 * A clip with a poster makes its player by itself when it comes near the screen and the browser is
	 * idle (still `preload="none"`, so nothing is fetched), rather than on Play. Default false: making
	 * players during a fast scroll past fifty clips dropped 9% of frames at 4x CPU, against none.
	 */
	loadClipsNearby?: boolean;
	/** A video page's card loads its player by itself when it comes near the screen and the browser is idle, rather than on a click. Default false. */
	loadEmbedsNearby?: boolean;
	/**
	 * A loaded player that has been more than two screens away for this many milliseconds goes back
	 * to its card, and picks up where it was when it loads again (when its player says where: YouTube's
	 * and any player that answers the same messages). Default null: players stay.
	 */
	unloadEmbedsAfter?: number | null;
}

export interface Services {
	uploads: Uploads;
	mediaPaths: MediaPaths;
	/** The embed block's players. Global like media paths, because the schema reads it (setEmbeds). */
	embeds: Embeds;
	/** How clips and video pages behave on the page (setPlayback). Off by default. */
	playback: Playback;
	mentions: MentionSource;
	pages?: PageSource;
	comments?: CommentStore;
}

/** The global defaults: what an editor uses for a service it wasn't given. */
export const defaults: Services = {
	// Set in media/upload.ts (which imports this file): a file kept in the document itself.
	uploads: { upload: () => Promise.reject(new Error('This editor has nowhere to keep files')) },
	mediaPaths: { url: (src) => src, path: (url) => url },
	mentions: { search: () => [], get: () => null },
	// Set just below, from media/paths.ts (which imports this file).
	embeds: { player: () => null },
	playback: {},
};

/** Sets a global default (the old setters call this). */
export function setDefault<K extends keyof Services>(key: K, value: Services[K]): void {
	defaults[key] = value;
}

/** An editor's services: its own where given, else the defaults as they are when read. */
export function resolveServices(own: Partial<Services> = {}): Services {
	const out = {} as Services;
	for (const key of ['uploads', 'mediaPaths', 'embeds', 'playback', 'mentions', 'pages', 'comments'] as const) {
		Object.defineProperty(out, key, { enumerable: true, get: () => own[key] ?? defaults[key] });
	}
	return out;
}
