/**
 * Attribute blocks, Pandoc's `{…}` after a link, a picture or a heading's text: what plain Markdown
 * has no syntax for.
 *
 *   [text](href){rel="nofollow sponsored"}      a link's rel (and target)
 *   ![alt](src){align=right width=300}          a picture's side and width
 *   ## Heading {#id}                            a heading's id
 *
 * A block holds `#id`, `.class` and `key=value` (the value bare, or in `"…"` or `'…'`), with spaces
 * between. A node or mark keeps its block as written (its `attributes`), so one nobody changed is
 * written back byte for byte and a key this editor knows nothing about is never dropped; these
 * functions read one key out of a block or change one in place. Braces that don't read as a block
 * (`{js=d.createElement(s);…}`) stay text. Pure string functions; no schema, no DOM.
 */

/** One item of a block: `#id` is the key `id`, `.name` the key `class`. */
export type Attribute = { key: string; value: string };

const ITEM = /\s*(?:#([^\s{}"'=.#]+)|\.([^\s{}"'=.#]+)|([A-Za-z_:][\w:.-]*)=(?:"([^"]*)"|'([^']*)'|([^\s{}"'=<>`;()]+)))(?=\s|$)/y;

type Token = Attribute & { from: number; to: number; valueFrom: number; valueTo: number; quote: string };

/** The items between a block's braces, with where each one sits in `inner`; null when it isn't a block. */
function tokens(inner: string): Token[] | null {
	const out: Token[] = [];
	let at = 0;
	while (at < inner.length) {
		if (!inner.slice(at).trim()) break;
		ITEM.lastIndex = at;
		const m = ITEM.exec(inner);
		if (!m) return null;
		const from = m.index + (m[0].length - m[0].trimStart().length);
		const to = m.index + m[0].length;
		if (m[1] !== undefined) out.push({ key: 'id', value: m[1], from, to, valueFrom: from + 1, valueTo: to, quote: '' });
		else if (m[2] !== undefined) out.push({ key: 'class', value: m[2], from, to, valueFrom: from + 1, valueTo: to, quote: '' });
		else {
			const quote = m[4] !== undefined ? '"' : m[5] !== undefined ? "'" : '';
			const value = m[4] ?? m[5] ?? m[6];
			const valueTo = to - quote.length;
			out.push({ key: m[3], value, from, to, valueFrom: valueTo - value.length, valueTo, quote });
		}
		at = to;
	}
	return out.length ? out : null;
}

/** A block as written, apart: the spaces before it and what is between its braces. */
function parts(block: string | null | undefined): { lead: string; inner: string; items: Token[] } | null {
	const m = /^(\s*)\{([^{}]*)\}$/.exec(block ?? '');
	const items = m && tokens(m[2]);
	return m && items ? { lead: m[1], inner: m[2], items } : null;
}

/** The attribute block whose `{` is at `at`: the block as written and where it ends, or null. */
export function attributesAt(text: string, at: number): { block: string; end: number } | null {
	if (text[at] !== '{') return null;
	const close = text.indexOf('}', at);
	if (close < 0) return null;
	const block = text.slice(at, close + 1);
	return parts(block) ? { block, end: close + 1 } : null;
}

/** `block` when it is an attribute block as written (spaces before it allowed), else null. */
export const keptAttributes = (block: string | null | undefined): string | null => (block && parts(block) ? block : null);

/** Every item of a block, in order. */
export function readAttributes(block: string | null | undefined): Attribute[] {
	return parts(block)?.items.map(({ key, value }) => ({ key, value })) ?? [];
}

/** One key's value in a block (the first, when it is there twice), or null. */
export function attributeOf(block: string | null | undefined, key: string): string | null {
	return parts(block)?.items.find((t) => t.key === key)?.value ?? null;
}

const BARE = /^[^\s{}"'=<>`;()]+$/;

/**
 * A block with `key` set to `value`, or taken out with null: the other items stay as written, and
 * so does the block when nothing changes. A new value is written in `"…"` unless `bare` asks for
 * none (`width=300`); a changed one keeps the quotes it had. Null when no item is left.
 */
export function withAttribute(block: string | null | undefined, key: string, value: string | null, { bare = false }: { bare?: boolean } = {}): string | null {
	const p = parts(block);
	const clean = value?.replace(/[{}"\n\r]/g, '') ?? null;
	const written = (quote: string) => {
		if (key === 'id') return `#${clean}`;
		if (key === 'class') return `.${clean}`;
		const q = quote || (bare && BARE.test(clean ?? '') ? '' : '"');
		return `${key}=${q}${clean}${q}`;
	};
	if (!p) return clean === null || clean === '' ? null : `{${written('')}}`;
	const had = p.items.find((t) => t.key === key);
	if (!had) return clean === null || clean === '' ? (block ?? null) : `${p.lead}{${p.inner.trimEnd()} ${written('')}}`;
	if (clean === had.value) return block ?? null;
	if (clean === null || clean === '') {
		if (p.items.length === 1) return null;
		// The item goes with the space before it (or after it, when it was first).
		const first = had === p.items[0];
		const inner = first ? p.inner.slice(0, had.from) + p.inner.slice(had.to).trimStart() : p.inner.slice(0, had.from).trimEnd() + p.inner.slice(had.to);
		return `${p.lead}{${inner}}`;
	}
	const fits = had.quote || BARE.test(clean);
	const next = fits && key !== 'id' && key !== 'class' ? p.inner.slice(0, had.valueFrom) + clean + p.inner.slice(had.valueTo) : p.inner.slice(0, had.from) + written(had.quote) + p.inner.slice(had.to);
	return `${p.lead}{${next}}`;
}

/** A key's value as words (`rel="nofollow sponsored"` is two). */
export const attributeWords = (block: string | null | undefined, key: string): string[] => (attributeOf(block, key) ?? '').split(/\s+/).filter(Boolean);

/** A block with one word of a key's value put in or taken out; the key goes with its last word. */
export function withAttributeWord(block: string | null | undefined, key: string, word: string, on: boolean): string | null {
	const words = attributeWords(block, key).filter((w) => w !== word);
	if (on) words.push(word);
	return withAttribute(block, key, words.length ? words.join(' ') : null);
}
