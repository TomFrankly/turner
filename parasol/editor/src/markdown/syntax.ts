/**
 * Markdown's small pieces of syntax, shared by the reader, the writer and the rules (through the
 * reader and writer they get): brackets, link destinations, code spans, emphasis closers and
 * escapes. Pure string functions; no schema, no DOM.
 */

/** The characters a backslash escapes. */
export const PUNCT = /[!-/:-@[-`{-~]/;
export const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
export const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Text with Markdown's backslash escapes taken out. */
export const unescape = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

/** An address as a browser reads its scheme: spaces and control characters taken out (`java\tscript:` is `javascript:`). */
// eslint-disable-next-line no-control-regex
const schemeOf = (href: string) => href.replace(/[\u0000-\u0020\u007f]/g, '');

/** Schemes that run or hold a page of their own: never kept as a link, whoever wrote it. */
const UNSAFE = /^(?:javascript|vbscript|livescript|jscript|mocha|data|blob|filesystem|view-source|jar|mhtml):/i;

/**
 * An address someone wrote, kept on a link so a save writes it back: any but a script's or a
 * `data:` one. A page may not be able to follow it (`obsidian://…`, `file:///…`, `page:abc`): what a
 * click goes to is `keptHref`'s to say, and the link mark draws the others without an `href`.
 */
export function writtenHref(raw: string | null | undefined): string | null {
	const href = (raw ?? '').trim();
	return !href || UNSAFE.test(schemeOf(href)) ? null : href;
}

/**
 * A link's address as a page may follow it: as written (`cells.md` stays relative) when it's web,
 * mail, phone or in-page, else null, a script's or another app's. The link mark, its card and the
 * format bar put only this in an `href` (extensions/link/href.ts).
 */
export function keptHref(raw: string | null | undefined): string | null {
	const href = (raw ?? '').trim();
	if (!href) return null;
	const probe = schemeOf(href);
	if (/^(https?:|mailto:|tel:|sms:)/i.test(probe)) return href;
	// `javascript:1/run()` has digits where a port would be, and runs.
	if (UNSAFE.test(probe)) return null;
	// A host and port (`localhost:5173/x`) isn't a scheme.
	return /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(probe) ? null : href;
}

/** Where a code span that opens at `i` (a run of `n` backticks) closes, or -1. */
export function codeClose(s: string, i: number, n: number): number {
	for (let j = i + n; j < s.length; ) {
		if (s[j] !== '`') {
			j++;
			continue;
		}
		let run = 0;
		while (s[j + run] === '`') run++;
		if (run === n) return j;
		j += run;
	}
	return -1;
}

const PAREN_MATH = /^\\\((?:[^\\\n]|\\[^()\n])+?\\\)/;
const DISPLAY_MATH = /^\$\$(?!\$)(?:[^$\\\n]|\\.)+\$\$(?!\$)/;
const DOLLAR_MATH = /^\$(?![\s$])(?:[^$\\\n]|\\.)*?[^\s$]\$(?![\d$])/;
/** What a pair of dollar signs round it says isn't math: a code span, a link, bold, a tag the page reads. */
const NOT_MATH = /`|\]\(|\]\[|\*\*|~~|==|<\/?(?:u|span|mark|br)[\s/>]/i;

/**
 * Where the math that starts at `i` ends, or -1: `\(x\)`, `$x$` (nothing but a space or a digit
 * outside the last `$`, as Pandoc reads it, so `$5 and $6` is money) and `$$x$$` in a line. It's kept
 * as written, both ways: a `\` or a `*` in it is the math's.
 */
export function mathEnd(s: string, i: number): number {
	if (s[i] !== '$' && !(s[i] === '\\' && s[i + 1] === '(')) return -1;
	const rest = s.slice(i);
	const m = s[i] === '\\' ? PAREN_MATH.exec(rest) : (DISPLAY_MATH.exec(rest) ?? DOLLAR_MATH.exec(rest));
	return m && !NOT_MATH.test(m[0]) ? i + m[0].length : -1;
}

/** Skips a code span, math or an escape at `j`; returns where scanning goes on, or j when there's neither. */
function skip(s: string, j: number): number {
	const math = s[j] === '$' || s[j] === '\\' ? mathEnd(s, j) : -1;
	if (math > 0) return math;
	if (s[j] === '\\' && j + 1 < s.length) return j + 2;
	if (s[j] === '`') {
		let n = 0;
		while (s[j + n] === '`') n++;
		const end = codeClose(s, j, n);
		return end < 0 ? j + n : end + n;
	}
	return j;
}

/** The `]` that closes the `[` at `i`, allowing nested brackets, or -1. */
export function bracketClose(s: string, i: number): number {
	let depth = 0;
	for (let j = i; j < s.length; ) {
		const k = skip(s, j);
		if (k !== j) {
			j = k;
			continue;
		}
		if (s[j] === '[') depth++;
		else if (s[j] === ']' && --depth === 0) return j;
		j++;
	}
	return -1;
}

/** A link or picture destination right after `](`: `(href)`, `(<href>)` or `(href "title")`. */
export function destination(s: string, open: number): { href: string; title?: string; end: number } | null {
	let j = open + 1;
	while (s[j] === ' ') j++;
	let href = '';
	if (s[j] === '<') {
		const inside = /^<((?:\\.|[^\\<>\n])*)>/.exec(s.slice(j));
		if (!inside) return null;
		href = unescape(inside[1]);
		j += inside[0].length;
	} else {
		let depth = 0;
		const start = j;
		for (; j < s.length; j++) {
			const c = s[j];
			if (c === '\\' && j + 1 < s.length) {
				j++;
				continue;
			}
			if (/\s/.test(c)) break;
			if (c === '(') depth++;
			else if (c === ')') {
				if (depth === 0) break;
				depth--;
			}
		}
		href = unescape(s.slice(start, j));
	}
	const title = /^\s+("[^"]*"|'[^']*')/.exec(s.slice(j));
	if (title) j += title[0].length;
	while (s[j] === ' ') j++;
	if (s[j] !== ')') return null;
	return title ? { href, title: manyLines(title[1].slice(1, -1)), end: j + 1 } : { href, end: j + 1 };
}

/** A new line in a picture's text or a title, where Markdown takes one line: as HTML writes one. */
export const oneLine = (text: string): string => text.replace(/\r?\n/g, '&#10;');
export const manyLines = (text: string): string => text.replace(/&#10;/g, '\n');

/** A link title as Markdown writes it after the address: `"…"`, or `'…'` when it holds a `"`. */
export function linkTitle(raw: string): string {
	const title = oneLine(raw);
	if (!title.includes('"')) return `"${title}"`;
	return title.includes("'") ? `"${title.replace(/"/g, '\u201d')}"` : `'${title}'`;
}

/** `[label](destination)` with its `[` at `i`, or null. */
export function linkAt(s: string, i: number): { label: string; href: string; title?: string; end: number } | null {
	const close = bracketClose(s, i);
	const dest = close > i && s[close + 1] === '(' ? destination(s, close + 1) : null;
	return dest ? { label: s.slice(i + 1, close), ...dest } : null;
}

/** Where emphasis opened by `delim` at `i` closes: the next run of the same delimiter that can close, or -1. */
export function delimClose(s: string, i: number, delim: string): number {
	const c = delim[0];
	let inner = false;
	for (let j = i + delim.length; j < s.length; ) {
		const k = skip(s, j);
		if (k !== j) {
			j = k;
			continue;
		}
		if (s[j] !== c) {
			j++;
			continue;
		}
		let run = 0;
		while (s[j + run] === c) run++;
		// A single * or _ closes on a run of one, or the last of three (`*a **b***`); ** and ~~ on the
		// last two of a run (`**a *b***`).
		const fits = delim.length === 1 ? run === 1 || run === 3 : run >= delim.length;
		// Three that close one and open the other (`*a***b**`): the first of them close it.
		const both = delim.length === 3 || (run === 3 && !inner && !isSpace(s[j + run]));
		const at = both ? j : j + run - delim.length;
		const closes = fits && !isSpace(s[at - 1]) && at > i + delim.length && (c !== '_' || !isWord(s[at + delim.length]));
		if (closes) return at;
		// Emphasis of the other kind opened (or closed) inside.
		if (run === 3 - delim.length) inner = !inner && !isSpace(s[j + run]);
		j += run;
	}
	return -1;
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────

/** `[[…]]` with no brackets inside, not followed by `(` or `[` (which would make it a link). */
const WIKI = /^\[\[[^[\]\n]+\]\](?![([])/;
/** The inline HTML the reader turns into marks or nodes, autolinks and comments. */
const MARKUP = /^<(?:\/?(?:u|span|mark|br|details|summary)(?=[\s/>])|(?:https?|mailto):|!--)/i;

/** How a piece of a block's text sits among the others, for `escapeText`. */
export type EscapeContext = {
	/** True when a `$` comes later in the block, in another piece: one that could pair with it is escaped. */
	dollarAfter?: boolean;
	/** True when more follows in the block: a `==` at the text's end could open a highlight there. */
	more?: boolean;
	/** True for text inside a `==…==`, where any two `=` would end it. */
	highlighted?: boolean;
	/** True when the tag at `at` would be read as one (a color the page has, a `<u>` that closes). Every tag the page knows when not given. */
	tag?(at: number): boolean;
};

/** Text with the characters that would read as Markdown escaped. */
export function escapeText(s: string, context: EscapeContext = {}): string {
	let out = '';
	for (let k = 0; k < s.length; k++) {
		const c = s[k];
		const prev = s[k - 1];
		const next = s[k + 1];
		const math = c === '$' || c === '\\' ? mathEnd(s, k) : -1;
		if (math > 0) {
			out += s.slice(k, math);
			k = math - 1;
			continue;
		}
		// A wiki link (`[[Other Note]]`, as Obsidian writes them) reads as text: kept as typed, so it keeps working there.
		const wiki = c === '[' && next === '[' ? WIKI.exec(s.slice(k)) : null;
		// …when nothing inside it would read as Markdown either.
		if (wiki && escapeText(wiki[0].slice(2, -2)) === wiki[0].slice(2, -2)) {
			out += wiki[0];
			k += wiki[0].length - 1;
		} else if (c === '\\') out += next === undefined || PUNCT.test(next) ? '\\\\' : c;
		else if (c === '`' || c === '*' || c === '[' || c === ']') out += '\\' + c;
		else if (c === '_' && !(isWord(prev) && isWord(next))) out += '\\_';
		else if (c === '~' && (prev === '~' || next === '~' || prev === undefined || next === undefined)) out += '\\~';
		else if (c === '=' && context.highlighted && (prev === '=' || next === '=')) out += '\\=';
		// Only a `==` that could open a highlight (`==x`): `a == b` and `===` are left as typed.
		else if (c === '=' && next === '=' && s[k + 2] !== '=' && (!isSpace(s[k + 2]) || (context.more && s[k + 2] === undefined))) out += '\\=';
		else if (c === '&' && /^&#(?:32|9|10);/.test(s.slice(k, k + 5))) out += '\\&';
		else if (c === '$' && context.dollarAfter && !isSpace(next)) out += '\\$';
		// Only a `<` that would read as markup (a tag the reader knows, an autolink, a comment): `<kbd>`, `a<b` and `<me@example.com>` stay as typed.
		else if (c === '<' && MARKUP.test(s.slice(k, k + 12)) && !(s.startsWith('<!--', k) ? s.includes('-->', k + 4) : context.tag && !context.tag(k))) out += '\\<';
		else out += c;
	}
	return out;
}

/** Text as a code span, with enough backticks around it. */
export function codeSpan(text: string): string {
	const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
	const ticks = '`'.repeat(longest + 1);
	const pad = text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' ') && text.trim()) ? ' ' : '';
	return `${ticks}${pad}${text}${pad}${ticks}`;
}

/** A link or picture address as Markdown writes it: in `<…>` when it has spaces or brackets. */
export function linkDest(href: string): string {
	return /[\s<>()]|\\[!-/:-@[-`{-~]/.test(href) ? `<${href.replace(/[<>]|\\(?=[!-/:-@[-`{-~]|$)/g, '\\$&')}>` : href;
}

/** How deep blocks or marks nest in one another when read; what is deeper stays text, so no file can overflow the reader. */
export const MAX_NESTING = 100;
