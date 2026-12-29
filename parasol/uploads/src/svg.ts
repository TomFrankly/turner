/**
 * SVG cleaned with DOMPurify's SVG profile, plus a few rules of our own on top: links only to
 * fragments (`#id`) or, for pictures, raster `data:` URLs; CSS `url()` only to fragments and no
 * `@import`; no `<foreignObject>`, animations, scripts, event handlers or doctype entities.
 *
 * DOMPurify needs a DOM. In the browser (and under jsdom) it uses the global `window`. Where
 * there is none (Node, a worker), hand it one first, e.g. from jsdom or linkedom:
 *
 *   import { JSDOM } from 'jsdom';
 *   setSvgWindow(new JSDOM('').window as unknown as SvgWindow);
 */
import { cleanCss } from './css';
import createDOMPurify, { type DOMPurify, type WindowLike } from 'dompurify';

export { cleanCss } from './css';

/** What `sanitizeSvg` needs from a window: what DOMPurify needs, and an `XMLSerializer`. */
export type SvgWindow = WindowLike & { XMLSerializer: typeof XMLSerializer };

const SVG_NS = 'http://www.w3.org/2000/svg';

const RASTER_DATA = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]*$/i;

/** A link an attribute may hold: a fragment (`#id`), or for pictures a raster data: URL. */
function safeHref(value: string, element: string): boolean {
	const v = value.trim();
	if (/^#[\w.:-]*$/.test(v)) return true;
	return (element === 'image' || element === 'feimage') && RASTER_DATA.test(v);
}

/** An attribute's CSS that could load a file: `url()` or a function like it, spelled out or with escapes. */
const MAY_LOAD = /\\|(?:url|src|image|image-set|expression)\(/i;

let chosenWindow: SvgWindow | null = null;
let purifier: { purify: DOMPurify; win: SvgWindow } | null = null;

/**
 * The window `sanitizeSvg` parses in, for where there is no global `window` (Node, workers).
 * Pass `null` to go back to the global one.
 */
export function setSvgWindow(win: SvgWindow | null): void {
	chosenWindow = win;
	purifier = null;
}

function getPurifier(): { purify: DOMPurify; win: SvgWindow } {
	if (purifier) return purifier;
	const win = chosenWindow ?? (typeof window === 'undefined' ? null : (window as unknown as SvgWindow));
	if (!win) throw new Error('sanitizeSvg needs a DOM: call setSvgWindow() with a window (jsdom, linkedom) first.');
	const purify = createDOMPurify(win);
	if (!purify.isSupported) throw new Error('sanitizeSvg: DOMPurify cannot run in this window.');

	purify.addHook('uponSanitizeElement', (node, data) => {
		// DOMPurify keeps <style> but not its CSS's outside references.
		if (data.tagName === 'style' && data.allowedTags.style) node.textContent = cleanCss(node.textContent ?? '');
	});
	purify.addHook('uponSanitizeAttribute', (node, data) => {
		const name = data.attrName;
		const value = data.attrValue;
		const element = node.localName.toLowerCase();
		if (name === 'href' || name === 'xlink:href') {
			if (!safeHref(value, element)) data.keepAttr = false;
			else data.attrValue = value.trim();
			return;
		}
		if (name === 'style') {
			data.attrValue = cleanCss(value);
			return;
		}
		if (/javascript:|vbscript:|data:(?!image\/(png|jpe?g|gif|webp|avif|bmp);)/i.test(value.replace(/\s+/g, ''))) {
			data.keepAttr = false;
			return;
		}
		if (value.includes('(') && MAY_LOAD.test(value)) data.attrValue = cleanCss(value);
	});
	purifier = { purify, win };
	return purifier;
}

/** The text from the `<svg>` root on, past a BOM, XML declaration, comments and doctype; or null. */
function fromRoot(input: string): string | null {
	let i = 0;
	const src = input.replace(/^﻿/, '');
	for (;;) {
		while (i < src.length && /\s/.test(src[i])) i++;
		if (src.startsWith('<?', i)) {
			const end = src.indexOf('?>', i + 2);
			if (end < 0) return null;
			i = end + 2;
		} else if (src.startsWith('<!--', i)) {
			const end = src.indexOf('-->', i + 4);
			if (end < 0) return null;
			i = end + 3;
		} else if (src.startsWith('<!', i)) {
			// A doctype, with or without an internal subset ([ … ]) of entities: all dropped.
			let depth = 0;
			let j = i + 2;
			for (; j < src.length; j++) {
				const c = src[j];
				if (c === '[') depth++;
				else if (c === ']') depth--;
				else if (c === '>' && depth <= 0) break;
			}
			i = j + 1;
		} else break;
	}
	return /^<svg[\s/>]/i.test(src.slice(i, i + 5)) ? src.slice(i) : null;
}

/** The most elements an SVG's `<use>` copies may add up to: far past any sprite or map, before a browser stalls. */
const COPIES_MAX = 200_000;
/** How many copies deep one may go. */
const COPY_DEPTH_MAX = 100;

/**
 * Whether drawing the SVG makes too many copies: a group that uses a group that uses a group, ten
 * times each, is a few lines that draw billions of shapes and hang the tab that shows them.
 */
function copiesTooMany(root: Element): boolean {
	const uses = root.getElementsByTagName('use');
	if (!uses.length) return false;
	const byId = new Map<string, Element>();
	for (const el of root.querySelectorAll('[id]')) if (!byId.has(el.id)) byId.set(el.id, el);
	const known = new Map<Element, number>();
	const open = new Set<Element>();
	/** The elements drawn for `el`: its own and its copies'. A copy of itself isn't drawn. */
	const drawn = (el: Element, depth: number): number => {
		const had = known.get(el);
		if (had !== undefined) return had;
		if (open.has(el)) return 0;
		if (depth > COPY_DEPTH_MAX) return Infinity;
		open.add(el);
		let n = 1 + el.getElementsByTagName('*').length;
		const inside = el.localName === 'use' ? [el] : [];
		for (const use of [...inside, ...el.getElementsByTagName('use')]) {
			const to = byId.get((use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '').slice(1));
			if (to) n += drawn(to, depth + 1);
			if (n > COPIES_MAX) break;
		}
		open.delete(el);
		known.set(el, n);
		return n;
	};
	return drawn(root, 0) > COPIES_MAX + root.getElementsByTagName('*').length;
}

/**
 * The SVG with only safe markup left, or null when the text isn't an SVG document (no `<svg>`
 * root) or its `<use>` copies would hang a browser. The result always declares the SVG namespace. Markup after the root is dropped.
 *
 * Needs a DOM: the global `window`, or one given to `setSvgWindow`. Throws without either.
 */
export function sanitizeSvg(input: string): string | null {
	const svg = fromRoot(input);
	if (svg === null) return null;
	const { purify, win } = getPurifier();
	const body = purify.sanitize(svg, {
		USE_PROFILES: { svg: true, svgFilters: true },
		// DOMPurify drops <use> for its outside references; the href rule above lets it point only
		// inside this file, which icon sprites need.
		ADD_TAGS: ['use'],
		// A dropped element takes its children with it (a <foreignObject>'s HTML, say).
		KEEP_CONTENT: false,
		RETURN_DOM: true,
	});
	const root = body.firstElementChild;
	if (!root || root.namespaceURI !== SVG_NS || root.localName !== 'svg' || copiesTooMany(root)) return null;
	// XMLSerializer writes well-formed XML (an SVG file, not HTML) and declares the namespace.
	return new win.XMLSerializer().serializeToString(root);
}
