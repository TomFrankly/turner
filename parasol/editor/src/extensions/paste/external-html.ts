/**
 * HTML from outside the editor (a paste, a drop) is read here before the schema's rules see it:
 * in a document of its own with no window, so its pictures don't load and its scripts don't run,
 * with script-like elements taken out and the text its own markup hides from a reader dropped
 * (a page can put words on the clipboard for an AI or a notes app to find, out of sight), and the
 * newlines its own style shows as line breaks made `<br>`s. The look a page's CSS gave its headings,
 * links and quotes isn't read as bold, underlined or italic text.
 *
 * There is no separate parser for the editor's own nodes (this schema has none a page couldn't
 * write anyway) and no removal log.
 */
import { Plugin } from 'prosemirror-state';
import type { PasteHandler } from '../../core/extension';

const REVEALABLE = '[hidden="until-found"], [role="tabpanel"], [class*="accordion"], [class*="collapse"], [class*="tab-pane"], [class*="tabpanel"], details';
const SR_ONLY = /(^|\s)(sr-only|visually-?hidden|screen-reader-text|screenreader-only|a11y-hidden|hide-?visually|offscreen)(\s|$)/i;
/** Elements that never become content. (An iframe stays: a YouTube player becomes a player block.) */
const DROP = 'script, style, template, noscript, object, embed, link, meta, base, frame, frameset';

/** Why a CSS declaration block hides what it styles, or null. */
export function hidingDeclarations(css: string): string | null {
	const decls = css.toLowerCase();
	const prop = (name: string) => {
		const m = decls.match(new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;]+)`));
		return m ? m[1].replace(/!important/, '').trim() : null;
	};
	if (prop('display') === 'none') return 'display';
	const vis = prop('visibility');
	if (vis === 'hidden' || vis === 'collapse') return 'visibility';
	const opacity = prop('opacity');
	if (opacity !== null && /^(0+(\.0*)?|\.0+)%?$/.test(opacity)) return 'opacity';
	const sized = prop('font-size')?.match(/^(\d*\.?\d+)(px|pt|em|rem|%)?$/);
	const least: Record<string, number> = { em: 0.15, rem: 0.15, '%': 15 };
	if (sized && Number(sized[1]) < (least[sized[2] ?? ''] ?? 2)) return 'tiny text';
	const color = prop('color');
	if (color !== null && (color === 'transparent' || /^rgba\([^)]*[,\s/]\s*0+(\.0*)?\s*\)$/.test(color) || /^#[0-9a-f]{6}00$/.test(color))) return 'transparent text';
	const clip = prop('clip');
	const clipPath = prop('clip-path');
	if ((clip && /rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(clip)) || (clipPath && /inset\(\s*50%|circle\(\s*0/.test(clipPath))) return 'clipped';
	const tiny = (v: string | null) => v !== null && /^(0|1)(px)?$/.test(v);
	if (tiny(prop('width')) && tiny(prop('height')) && /hidden|clip/.test(prop('overflow') ?? '')) return 'clipped';
	const position = prop('position');
	if (position === 'absolute' || position === 'fixed') {
		const far = (v: string | null) => v !== null && /^-\d/.test(v) && parseFloat(v) <= -999;
		if (far(prop('left')) || far(prop('top')) || /translate[xy]?\(\s*-\d{4,}/.test(prop('transform') ?? '')) return 'off page';
	}
	const indent = prop('text-indent');
	if (indent && parseFloat(indent) <= -999) return 'off page';
	return null;
}

/** Removes the elements under `root` that its markup hides (and that hold text). Run it before <style> blocks go. */
export function dropStaticHidden(root: Element): number {
	const controlled = new Set<string>();
	for (const el of root.querySelectorAll('[aria-controls]')) for (const id of (el.getAttribute('aria-controls') ?? '').split(/\s+/)) if (id) controlled.add(id);
	// Closed details, tabs and accordions are for the reader to open: they stay.
	const revealable = (el: Element) => el.matches(REVEALABLE) || (!!el.id && controlled.has(el.id)) || !!el.closest('details');
	const hits = new Set<Element>();
	const consider = (el: Element) => {
		if (el !== root && !revealable(el)) hits.add(el);
	};
	// Rules from the HTML's own style blocks.
	for (const style of root.querySelectorAll('style')) {
		const css = (style.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
		for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
			if (!hidingDeclarations(m[2])) continue;
			for (const selector of m[1].split(',')) {
				const s = selector.trim();
				if (!s || /::?(before|after|placeholder|marker|selection)/.test(s)) continue;
				try {
					for (const el of root.querySelectorAll(s)) consider(el);
				} catch {
					/* a selector this document can't run */
				}
			}
		}
	}
	for (const el of root.querySelectorAll('*')) {
		if (el.hasAttribute('hidden') && el.getAttribute('hidden') !== 'until-found') consider(el);
		const style = el.getAttribute('style');
		if (style && hidingDeclarations(style)) consider(el);
		const cls = el.getAttribute('class');
		if (cls && SR_ONLY.test(cls)) consider(el);
	}
	let count = 0;
	for (const el of hits) {
		if (!root.contains(el) || !(el.textContent ?? '').trim()) continue;
		el.remove();
		count++;
	}
	return count;
}

const WHITE_SPACE = /(?:^|[;\s])white-space\s*:\s*([a-z-]+)/i;
/** `white-space` values that show a text's newlines (an app's text, a YouTube description, copied with its style). */
const KEEPS_NEWLINES = new Set(['pre', 'pre-wrap', 'pre-line', 'break-spaces']);

/** Whether the nearest `white-space` in the inline styles from `el` up to `root` keeps newlines. */
function keepsNewlines(el: Element | null, root: Element): boolean {
	for (; el && el !== root.parentElement; el = el.parentElement) {
		const m = WHITE_SPACE.exec(el.getAttribute('style') ?? '');
		if (m) return KEEPS_NEWLINES.has(m[1].toLowerCase());
	}
	return false;
}

const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIGURE|FOOTER|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/;
const isBlock = (n: Node | null) => !!n && n.nodeType === 1 && BLOCK.test((n as Element).tagName);

/** Only spaces and newlines, at the edge of a block or next to one: the markup's own indenting, not a line of text. */
const betweenBlocks = (text: Text) => !text.data.trim() && (isBlock(text.previousSibling) || isBlock(text.nextSibling) || ((!text.previousSibling || !text.nextSibling) && isBlock(text.parentElement)));

/**
 * The newlines in text that its own style shows as line breaks, as `<br>`s: the schema reads HTML
 * text with newlines folded into spaces, as a browser does where no style keeps them. `<pre>`
 * and code are left for the code block, which keeps its newlines as text.
 */
export function keepStyledNewlines(root: Element): void {
	const doc = root.ownerDocument;
	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const texts: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/[\r\n]/.test((n as Text).data)) texts.push(n as Text);
	for (const text of texts) {
		if (betweenBlocks(text) || !keepsNewlines(text.parentElement, root) || text.parentElement?.closest('pre, code, textarea')) continue;
		const parts = text.data.split(/\r\n?|\n/);
		const out = doc.createDocumentFragment();
		parts.forEach((part, i) => {
			if (i) out.append(doc.createElement('br'));
			if (part) out.append(part);
		});
		text.replaceWith(out);
	}
}

/**
 * What a table can't hold here, put where it can be read: a caption becomes a line above its table,
 * and a table inside a cell becomes lines in that cell, one for each of its own.
 */
function plainTables(root: Element) {
	const doc = root.ownerDocument;
	const line = (from: Element) => {
		const p = doc.createElement('p');
		p.append(...from.childNodes);
		return p;
	};
	for (const caption of root.querySelectorAll('table > caption')) {
		const table = caption.parentElement!;
		if (caption.textContent?.trim()) table.before(line(caption));
		caption.remove();
	}
	// The innermost first, so a table three deep comes out as lines too.
	for (const inner of [...root.querySelectorAll('td table, th table')].reverse()) {
		const cells = [...inner.querySelectorAll('td, th')];
		inner.replaceWith(...cells.flatMap((cell) => (cell.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, pre, blockquote') ? [...cell.childNodes] : [line(cell)])));
	}
}

/** Elements a page gives a look of their own (a heavy heading, an italic quote, an underlined link): that look isn't formatting on their words. */
const STYLED = 'h1, h2, h3, h4, h5, h6, th, dt, caption, figcaption, summary, blockquote, a[href]';
/** What a browser's copy writes on each outermost piece, with every other inherited property. */
const WHOLE_STYLE = '[style*="orphans"][style*="widows"]';
/** What the marks' rules read from a style, the tags that say the same on purpose, and the values that say a tag doesn't show as that. */
const LOOKS = [
	{ props: ['font-weight'], tags: 'strong, b', off: /^(normal|lighter|[1-4]\d{2})$/, styled: STYLED },
	// A link isn't italic by itself.
	{ props: ['font-style'], tags: 'em, i', off: /^normal$/, styled: STYLED.replace(', a[href]', '') },
	{ props: ['text-decoration', 'text-decoration-line'], tags: 'u, s, strike, del', off: /^none\b/, styled: STYLED },
];
/** Some elements have no `style` to read (MathML in some browsers). */
type Styled = Element & { style?: CSSStyleDeclaration };
const lookOf = (el: Styled, props: string[]) => props.map((p) => el.style?.getPropertyValue(p)).find(Boolean) ?? '';
/** Takes a look out of an element's style. A line through its words says something, whatever has it: it stays. */
function dropLook(el: Styled, props: string[]): void {
	const struck = lookOf(el, props).includes('line-through');
	for (const p of props) el.style?.removeProperty(p);
	if (struck) el.style?.setProperty('text-decoration', 'line-through');
}

/**
 * A look isn't formatting. A browser copying a page writes what the page's CSS gave each element
 * into its style, so a plain `<h2>` arrives as `<h2 style="font-weight: 700">`, and the marks'
 * rules would read its text as bold (a link's as underlined, a quote's as italic). Gone here:
 *
 * - the look of an element a page styles (STYLED), and of what's in it that only repeats it;
 * - a quote's look on every paragraph in it: on some, it's a bold paragraph among plain ones;
 * - the look of a copy of part of a text, whose pieces come in spans with every inherited property
 *   written out (WHOLE_STYLE), when all of them have it: on some, it's bold words in a sentence. One
 *   piece alone keeps it: a bold word copied by itself comes just as a header cell's text does;
 * - an underline inside a link (Google Docs puts it on a span there);
 * - `<b>`, `<em>`, `<u>` and the like whose own style says they don't show as that.
 *
 * What's marked with a tag stays, and so does a style on a few words (Google Docs' bold).
 */
export function dropOwnLook(root: Element): void {
	const pieces = [...root.querySelectorAll<Styled>(WHOLE_STYLE)];
	for (const { props, tags, off, styled } of LOOKS) {
		const drop = (el: Styled) => dropLook(el, props);
		// A tag with no look written says it by itself (a browser leaves out what the tag gives).
		const looks = new Set(pieces.filter((el) => lookOf(el, props) || !el.matches(tags)).map((el) => lookOf(el, props)));
		for (const el of root.querySelectorAll<Styled>(`:is(${tags})[style]`)) {
			if (!off.test(lookOf(el, props))) continue;
			while (el.firstChild) el.before(el.firstChild);
			el.remove();
		}
		if (looks.size === 1 && pieces.length > 1) pieces.forEach(drop);
		for (const el of root.querySelectorAll<Styled>(styled)) {
			const look = lookOf(el, props);
			drop(el);
			// A quote's look is often on the paragraphs in it.
			if (el.matches('blockquote')) {
				const lines = [...el.querySelectorAll<Styled>('p, div')];
				const theirs = new Set(lines.filter((line) => !line.querySelector('p, div')).map((line) => lookOf(line, props)).map((l) => (off.test(l) ? '' : l)));
				if (theirs.size === 1) lines.forEach(drop);
			}
			if (look) for (const c of el.querySelectorAll<Styled>('[style]')) if (lookOf(c, props) === look) drop(c);
		}
	}
	for (const el of root.querySelectorAll<Styled>('a[href] [style*="underline"]')) dropLook(el, ['text-decoration', 'text-decoration-line']);
}

/** The HTML in the body of a windowless document, cleaned: nothing in it loads or runs, nothing hidden stays. */
export function externalHtmlBody(html: string): HTMLElement {
	const doc = document.implementation.createHTMLDocument('');
	// Word's downlevel-revealed conditionals (`<![if !supportLists]>`), which some parsers keep as text.
	doc.body.innerHTML = html.replace(/<!\[(?:end)?if[^\]]*\]>/gi, '');
	dropStaticHidden(doc.body);
	for (const el of doc.body.querySelectorAll(DROP)) el.remove();
	plainTables(doc.body);
	dropOwnLook(doc.body);
	keepStyledNewlines(doc.body);
	return doc.body;
}

/** The same HTML, cleaned (for `transformPastedHTML`). */
export function cleanExternalHtml(html: string): string {
	return externalHtmlBody(html).innerHTML;
}

/** First of the paste plugins: every pasted or dropped piece of HTML is cleaned before anything reads it. */
export function buildExternalHtmlPlugin(): Plugin {
	return new Plugin({ props: { transformPastedHTML: cleanExternalHtml } });
}

/** The cleanup as a paste handler: first of all, so every other handler reads clean HTML. */
export const externalHtml: PasteHandler = { name: 'external-html', priority: 960, transformPastedHTML: cleanExternalHtml };
