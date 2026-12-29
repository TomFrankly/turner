/**
 * The picture, clip and video-page nodes. Each holds no text (`holdsNoText`), so the + line
 * (insert-line) draws on its edges.
 *
 * parseDOM and toDOM read the global media paths (setMediaPaths): a schema is shared by every
 * editor made from it, so an editor's own `services.mediaPaths` reaches its node views, not these.
 *
 * A picture from another site is asked for without a referrer, so that site doesn't learn which page
 * shows it. A `video` has no such attribute: only the app's Referrer-Policy header reaches it.
 */
import { DOMSerializer, type DOMOutputSpec, type Node as PMNode, type NodeSpec } from 'prosemirror-model';
import type { NodeView } from 'prosemirror-view';
import type { MediaPaths } from '../../core/services';
import { keptAttributes } from '../../markdown/attributes';
import { keptHref } from '../../markdown/syntax';
import { pictureAlign, picturePixels } from './align';
import { readWidth } from './width';
import { embedUrl, mediaPath, mediaUrl } from './paths';

/**
 * The stored path a copy from the editor wrote in `data-src`: a web
 * address or a path with no scheme of its own (`references/media/x.webp`); anything else is ignored.
 */
function storedSrc(el: HTMLElement): string | null {
	const src = el.getAttribute('data-src')?.trim();
	if (!src || /^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return null;
	return src;
}

/** A picture's `img` as the schema reads it: what it stores, or false for one we couldn't load later. */
function readImg(el: HTMLElement): { src: string; alt: string; link?: string } | false {
	// Our own copy says what it stored (clipboard html.ts), even when it sends the picture as data.
	const stored = storedSrc(el);
	const link = keptHref(el.getAttribute('data-link') ?? '');
	if (stored) return { src: stored, alt: el.getAttribute('alt') ?? '', ...(link && { link }) };
	const src = el.getAttribute('src') ?? '';
	// A picture pasted as data, or from a page's own files, has nothing we could load later.
	if (!/^(https?:)?\/\//i.test(src) && !src.startsWith('/api/media/')) return false;
	return { src: mediaPath(src.startsWith('//') ? `https:${src}` : src), alt: el.getAttribute('alt') ?? '', ...(link && { link }) };
}

/** A width written as `data-width` (a percent), or null. */
const widthOf = (el: Element | null): number | null => readWidth(el?.getAttribute('data-width'));

/**
 * A picture. `src` is a path under content/ (references/media/…) or a web address. `width` is a
 * percent of the page (null: its own size, at most the page's); `caption` the text under it (null:
 * none). Both are set in the picture's view (picture-view.ts); a picture with either is written as a `figure`.
 * `link` is the address a click on it opens (null: none), set from its bar's Link; in Markdown the
 * picture is inside the link, `[![alt](src)](link)`, alone on its line.
 */
export const image: NodeSpec = {
	group: 'block',
	atom: true,
	draggable: true,
	holdsNoText: true,
	/** `attributes`: its Markdown attribute block as written, `{align=right width=300}` (align.ts reads it), or null. */
	attrs: { src: {}, alt: { default: '' }, width: { default: null }, caption: { default: null }, attributes: { default: null }, link: { default: null } },
	parseDOM: [
		{
			// 60: a figure is read whole (above the default 50), so its caption doesn't become a paragraph.
			tag: 'figure',
			priority: 60,
			getAttrs(dom) {
				const el = dom as HTMLElement;
				const img = el.querySelector('img[src]') as HTMLElement | null;
				const read = img && readImg(img);
				if (!read) return false;
				const caption = el.querySelector('figcaption')?.textContent?.replace(/\s+/g, ' ').trim();
				return { ...read, width: widthOf(el) ?? widthOf(img), caption: caption || null, attributes: keptAttributes(el.getAttribute('data-attributes') ?? img?.getAttribute('data-attributes')) };
			},
		},
		{
			tag: 'img[src]',
			getAttrs(dom) {
				const el = dom as HTMLElement;
				const read = readImg(el);
				if (!read) return false;
				const caption = el.getAttribute('data-caption');
				return { ...read, width: widthOf(el), caption: caption || null, attributes: keptAttributes(el.getAttribute('data-attributes')) };
			},
		},
	],
	toDOM: (node) => pictureDOM(node, { src: mediaUrl(node.attrs.src), alt: node.attrs.alt, class: 'ref-image', draggable: 'true', ...(node.attrs.link && { 'data-link': String(node.attrs.link) }) }),
};

/**
 * A picture as HTML: its `img` (with `img` as its attributes, and no referrer), in a `figure` when it has a width, a
 * caption or an attribute block (its side and its width in pixels: align.ts).
 */
export function pictureDOM(node: PMNode, img: Record<string, string>): DOMOutputSpec {
	img = { referrerpolicy: 'no-referrer', ...img };
	const width = readWidth(node.attrs.width);
	const caption = typeof node.attrs.caption === 'string' && node.attrs.caption ? node.attrs.caption : null;
	const block = keptAttributes(node.attrs.attributes);
	if (width === null && caption === null && !block) return ['img', img];
	const align = pictureAlign(node);
	const px = width === null ? picturePixels(node) : null;
	const at = {
		...(width !== null && { 'data-width': String(width) }),
		...(px !== null && { 'data-sized': '' }),
		...(align && { 'data-align': align }),
		...(block && { 'data-attributes': block.trim() }),
		...(width !== null ? { style: `width: ${width}%` } : px !== null ? { style: `width: ${px}px` } : {}),
	};
	const figcaption: DOMOutputSpec[] = caption === null ? [] : [['figcaption', { class: 'ref-caption' }, caption]];
	return ['figure', { class: 'ref-figure', ...at }, ['img', img], ...figcaption];
}

/**
 * A picture inside a line of text or inside a link: `[![alt](src)](href)`, an icon
 * in a sentence. Not the block picture: it isn't resized or captioned here, only kept and shown in
 * the line, with its alt text, its title (`![alt](src "title")`) and its attribute block
 * (`{align=right width=300}`) written back as they were read. A link around it is its link mark
 * (`linkable`: the Markdown writer keeps a link on it, where it drops one on a mention).
 */
export const inlineImage: NodeSpec = {
	inline: true,
	group: 'inline',
	atom: true,
	draggable: true,
	linkable: true,
	attrs: { src: {}, alt: { default: '' }, title: { default: null }, attributes: { default: null } },
	parseDOM: [
		{
			// 70: a picture in a link is this one, before the block picture (50) and a figure (60), so the link stays.
			tag: 'a[href] img[src], img.ref-inline-image[src]',
			priority: 70,
			getAttrs(dom) {
				const el = dom as HTMLElement;
				const read = readImg(el);
				if (!read) return false;
				const title = el.getAttribute('data-title') ?? el.getAttribute('title');
				return { ...read, title: title || null, attributes: keptAttributes(el.getAttribute('data-attributes')) };
			},
		},
	],
	toDOM: (node) => inlineSpec(node, mediaUrl(node.attrs.src)),
};

function inlineSpec(node: PMNode, src: string): DOMOutputSpec {
	const block = keptAttributes(node.attrs.attributes);
	const align = pictureAlign(node);
	const px = picturePixels(node);
	return [
		'img',
		{
			class: 'ref-inline-image',
			referrerpolicy: 'no-referrer',
			src,
			alt: node.attrs.alt,
			'data-src': node.attrs.src,
			...(node.attrs.title && { 'data-title': node.attrs.title }),
			...(block && { 'data-attributes': block.trim() }),
			...(align && { 'data-align': align }),
			...(px !== null && { style: `width: ${px}px` }),
		},
	];
}

/** The inline picture in an editor: its HTML, loaded through the editor's own media paths, lazily. */
export function inlinePictureView(node: PMNode, paths: MediaPaths): NodeView {
	const dom = DOMSerializer.renderSpec(document, inlineSpec(node, paths.url(String(node.attrs.src)))).dom as HTMLImageElement;
	dom.setAttribute('loading', 'lazy');
	dom.setAttribute('decoding', 'async');
	return { dom };
}

/** A positive whole number of pixels from an attribute, or null. */
const pixels = (v: string | null | undefined) => (v && /^\d+$/.test(v.trim()) && Number(v) > 0 ? Number(v) : null);

/**
 * A clip's box: its width over its height, when the clip says (so its space is kept before it
 * loads), and nothing otherwise.
 */
export function clipRatio(attrs: { width?: unknown; height?: unknown }): string | null {
	const w = Number(attrs.width);
	const h = Number(attrs.height);
	return w > 0 && h > 0 ? `${w} / ${h}` : null;
}

/**
 * A clip, played in place. `src` as for a picture. Drawn by a node view (view.ts) so its controls work.
 * `poster` (a picture's path, kept like `src`), `width` and `height` (its pixels) and `title` are
 * optional: a clip with a poster shows it, in a box the clip's shape, until it's played or comes
 * near the screen, and loads nothing before it plays (view.ts).
 */
export const video: NodeSpec = {
	group: 'block',
	atom: true,
	draggable: true,
	holdsNoText: true,
	/** `loop` and `alt`: a looping clip, `![loop: what it shows](clip.mp4)` in Markdown. */
	attrs: { src: {}, loop: { default: false }, alt: { default: '' }, poster: { default: null }, width: { default: null }, height: { default: null }, title: { default: null } },
	parseDOM: [
		{
			tag: 'video',
			getAttrs(dom) {
				const el = dom as HTMLElement;
				const poster = el.getAttribute('data-poster') ?? el.getAttribute('poster');
				const more = {
					loop: el.hasAttribute('loop'),
					alt: el.getAttribute('aria-label') ?? '',
					poster: poster && (/^https?:\/\//i.test(poster) || !/^[a-z][a-z0-9+.-]*:/i.test(poster)) ? mediaPath(poster) : null,
					width: pixels(el.getAttribute('width')),
					height: pixels(el.getAttribute('height')),
					title: el.getAttribute('data-title') || null,
				};
				const stored = storedSrc(el);
				if (stored) return { src: stored, ...more };
				const src = el.getAttribute('src') ?? el.querySelector('source')?.getAttribute('src') ?? '';
				return /^https?:\/\//i.test(src) || src.startsWith('/api/media/') ? { src: mediaPath(src), ...more } : false;
			},
		},
	],
	toDOM: (node) => {
		const { loop, alt, poster, width, height, title } = node.attrs;
		// A looping clip plays by itself, muted, with no controls (as view.ts draws it).
		const play = loop ? { loop: '', muted: '', autoplay: '', preload: 'auto', ...(alt ? { 'aria-label': alt } : {}) } : { controls: '', preload: poster ? 'none' : 'metadata' };
		const ratio = clipRatio(node.attrs);
		const more = {
			...(poster ? { poster: mediaUrl(poster), 'data-poster': poster } : {}),
			...(ratio ? { width: String(width), height: String(height) } : {}),
			...(title ? { 'data-title': title, ...(loop ? {} : { 'aria-label': title }) } : {}),
		};
		return ['div', { class: poster ? 'ref-media ref-video' : 'ref-media', ...(ratio ? { style: `--clip-ratio: ${ratio}` } : {}) }, ['video', { src: mediaUrl(node.attrs.src), playsinline: '', ...play, ...more }]];
	},
};

/** A video page's own title (a real picture text), else its caption: what names its player. */
const embedName = (node: PMNode): string => {
	const alt = typeof node.attrs.alt === 'string' && node.attrs.alt.trim().toLowerCase() !== 'video' ? node.attrs.alt.trim() : '';
	return alt || (typeof node.attrs.title === 'string' ? node.attrs.title : '');
};

/** A video page (YouTube, Vimeo, Loom) played in place. `href` is the page's own address. */
export const embed: NodeSpec = {
	group: 'block',
	atom: true,
	draggable: true,
	holdsNoText: true,
	/**
	 * `title`: the caption under it where the page UI shows one, `![video](href "Caption")` in
	 * Markdown (without the page UI, what the card says). `alt`: the picture text it was written
	 * with, kept so a player written as a picture (`![](href)`) is written back the same; a real
	 * one (not `video`) is the video's own title, which the card shows (`![Title](href)`).
	 */
	attrs: { href: {}, title: { default: null }, alt: { default: 'video' } },
	parseDOM: [
		{
			tag: 'div[data-embed]',
			getAttrs: (dom) => {
				const href = (dom as HTMLElement).getAttribute('data-embed') ?? '';
				const alt = (dom as HTMLElement).getAttribute('data-alt');
				return embedUrl(href) ? { href, title: (dom as HTMLElement).getAttribute('data-title') || null, ...(alt !== null && { alt }) } : false;
			},
		},
		{
			tag: 'iframe[src]',
			getAttrs: (dom) => {
				const el = dom as HTMLElement;
				const href = el.getAttribute('src') ?? '';
				// A player's own name is the video's title, not a caption: kept as its picture text, unless
				// it's only the player's ("YouTube video player").
				const named = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
				return embedUrl(href) ? { href, ...(named && !/\bplayer$/i.test(named) && { alt: named }) } : false;
			},
		},
	],
	toDOM: (node) => [
		'div',
		{
			class: 'ref-media ref-embed',
			'data-embed': embedUrl(node.attrs.href) ? node.attrs.href : '',
			...(node.attrs.title ? { 'data-title': node.attrs.title } : {}),
			// Written as a picture: kept through a copy and paste.
			...(node.attrs.alt != null && node.attrs.alt !== 'video' ? { 'data-alt': String(node.attrs.alt) } : {}),
		},
		['iframe', { src: embedUrl(node.attrs.href) ?? 'about:blank', loading: 'lazy', ...(embedName(node) ? { 'aria-label': embedName(node) } : {}), allow: 'fullscreen; picture-in-picture; encrypted-media', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin' }],
	],
};
