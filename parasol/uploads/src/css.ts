/**
 * CSS from a file someone else made, with everything that reaches outside the file taken out. Read
 * a token at a time, the way a browser reads it, so an address can't be hidden in an escape
 * (`\75rl(…)`), a comment, a string left open or a function that isn't `url()`. One pass, however
 * the text is built.
 */

/** Functions that load a file named by a string inside them, with no `url()`, and IE's `expression()`. */
const LOADS = new Set(['src', 'image', 'image-set', '-webkit-image-set', 'expression']);
/** Properties and schemes that ran code in old browsers. */
const RUNS = new Set(['behavior', '-moz-binding', 'javascript', 'vbscript']);

const FRAGMENT = /^#[\w.:-]*$/;
const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\t';
const isName = (c: string) => /[\w-]/.test(c) || c > '\x7f';
const isHex = (c: string | undefined) => c !== undefined && /[0-9a-f]/i.test(c);

/** What an escape at `at` (its `\`) means, and where it ends. A `\` at the end of a line or the text means nothing. */
function escape(css: string, at: number): { char: string; end: number } {
	let end = at + 1;
	if (end >= css.length) return { char: '', end };
	if (!isHex(css[end])) {
		const char = String.fromCodePoint(css.codePointAt(end)!);
		return { char: char === '\n' ? '' : char, end: end + char.length };
	}
	while (end < at + 7 && isHex(css[end])) end++;
	const code = parseInt(css.slice(at + 1, end), 16);
	if (isSpace(css[end] ?? '')) end++;
	return { char: code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd', end };
}

/** The string that opens at `at`: what it says, where it ends, and whether it was closed. */
function string(css: string, at: number): { text: string; end: number; closed: boolean } {
	const quote = css[at];
	let text = '';
	let i = at + 1;
	while (i < css.length && css[i] !== quote) {
		if (css[i] === '\n') return { text, end: i, closed: false };
		if (css[i] === '\\') {
			const e = escape(css, i);
			text += e.char;
			i = e.end;
		} else text += css[i++];
	}
	return { text, end: Math.min(i + 1, css.length), closed: i < css.length };
}

/** The name at `at` as a browser reads it (escapes decoded), and where it ends. */
function word(css: string, at: number): { name: string; end: number } {
	let name = '';
	let i = at;
	while (i < css.length) {
		if (css[i] === '\\' && css[i + 1] !== '\n' && i + 1 < css.length) {
			const e = escape(css, i);
			name += e.char;
			i = e.end;
		} else if (isName(css[i])) name += css[i++];
		else break;
	}
	return { name: name.toLowerCase(), end: i };
}

/** Where a comment that opens at `at` ends. */
function comment(css: string, at: number): number {
	const end = css.indexOf('*/', at + 2);
	return end < 0 ? css.length : end + 2;
}

/** Past the bracket that closes the one just opened before `at`, strings, comments and brackets inside it included. */
function past(css: string, at: number): number {
	let depth = 1;
	let i = at;
	while (i < css.length) {
		const c = css[i];
		if (c === '"' || c === "'") i = string(css, i).end;
		else if (c === '\\') i = escape(css, i).end;
		else if (c === '/' && css[i + 1] === '*') i = comment(css, i);
		else {
			i++;
			if (c === '(') depth++;
			else if (c === ')' && --depth === 0) break;
		}
	}
	return i;
}

/** The address in a `url(` whose inside starts at `at` (null when it isn't a plain address), and where the whole ends. */
function address(css: string, at: number): { target: string | null; end: number } {
	let i = at;
	while (i < css.length && isSpace(css[i])) i++;
	if (css[i] === '"' || css[i] === "'") {
		const s = string(css, i);
		i = s.end;
		while (i < css.length && isSpace(css[i])) i++;
		return css[i] === ')' && s.closed ? { target: s.text, end: i + 1 } : { target: null, end: past(css, i) };
	}
	let target = '';
	while (i < css.length && css[i] !== ')') {
		if (css[i] === '\\') {
			const e = escape(css, i);
			target += e.char;
			i = e.end;
		} else target += css[i++];
	}
	return { target: i < css.length ? target : null, end: Math.min(i + 1, css.length) };
}

/** Past an `@import`'s rule: its `;`, or the block or text that ends it. */
function pastRule(css: string, at: number): number {
	let i = at;
	while (i < css.length && css[i] !== ';' && css[i] !== '{' && css[i] !== '}') {
		const c = css[i];
		if (c === '"' || c === "'") i = string(css, i).end;
		else if (c === '\\') i = escape(css, i).end;
		else if (c === '/' && css[i + 1] === '*') i = comment(css, i);
		else i = c === '(' ? past(css, i + 1) : i + 1;
	}
	return css[i] === ';' ? i + 1 : i;
}

/**
 * `url(…)` only to a fragment (`#id`); no `@import`, nothing else that loads a file, and no
 * `expression()`, scripts or bindings. `<` is written so it can't open or close a tag. What's taken
 * out leaves a space or `none`, so the text around it never joins into something new.
 */
export function cleanCss(input: string): string {
	const css = input.replace(/\r\n?|\f/g, '\n').replace(/\0/g, '\ufffd');
	let out = '';
	let i = 0;
	while (i < css.length) {
		const c = css[i];
		if (c === '"' || c === "'") {
			const s = string(css, i);
			// One left open ends at the line's end, and a browser drops what it's in.
			out += s.closed ? css.slice(i, s.end).replace(/</g, '\\3c ') : ' ';
			i = s.end;
		} else if (c === '/' && css[i + 1] === '*') {
			out += '/**/';
			i = comment(css, i);
		} else if (c === '@') {
			const w = word(css, i + 1);
			if (w.name === 'import') {
				out += ' ';
				i = pastRule(css, w.end);
			} else {
				out += css.slice(i, w.end);
				i = w.end;
			}
		} else if (isName(c) || c === '\\') {
			const w = word(css, i);
			if (w.end === i) {
				// A `\` that escapes nothing.
				out += ' ';
				i++;
			} else if (css[w.end] === '(') {
				if (w.name === 'url') {
					const a = address(css, w.end + 1);
					out += a.target !== null && FRAGMENT.test(a.target.trim()) ? (css.slice(i, a.end).includes('\\') ? `url(${a.target.trim()})` : css.slice(i, a.end)) : 'none';
					i = a.end;
				} else if (LOADS.has(w.name)) {
					out += 'none';
					i = past(css, w.end + 1);
				} else {
					out += css.slice(i, w.end + 1);
					i = w.end + 1;
				}
			} else {
				let after = w.end;
				if (RUNS.has(w.name)) while (after < css.length && isSpace(css[after])) after++;
				if (RUNS.has(w.name) && css[after] === ':') {
					out += ' ';
					i = after + 1;
				} else {
					out += css.slice(i, w.end);
					i = w.end;
				}
			}
		} else {
			out += c === '<' ? ' ' : c;
			i++;
		}
	}
	return out;
}
