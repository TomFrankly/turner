/**
 * Markdown out: each block by its extension's writer, a blank line between blocks (none where a
 * rule says they're tight: the rows of one list, footnotes), and each block's text with its marks
 * opened and closed only where they change. A nested block has every line indented under
 * the text of the block it's nested in. A copy puts this on the clipboard as plain text
 * (extensions/clipboard); a page kept as a `.md` file is written with it.
 *
 * Each node's and mark's case lives in the extension that owns it. No DOM or Svelte.
 */
import type { Mark, Node } from 'prosemirror-model';
import type { MarkdownMarkWriter, MarkdownWriter } from '../core/markdown';
import { depthOf } from '../model/depth';
import { isTight, rulesOf, type Rules } from './rules';
import { attributesAt } from './attributes';
import { codeSpan, escapeText, linkDest } from './syntax';
import { definitionsIn, labelKey, type Definition } from './verbatim';
import { readsAsMarkup, type LineBreaks } from './read';

/** How Markdown is written. */
export type WriteOptions = {
	/** Blocks' Markdown kept by node (a WeakMap of the caller's own), so a block that didn't change isn't written again. */
	cache?: WeakMap<Node, string>;
	/**
	 * How the page reads its single line breaks (LineBreaks, as `fromMarkdown` read it). With
	 * `paragraph`, each block keeps the blank lines it was read with (`gap`), and two paragraphs
	 * with none kept (one added in the editor) go on the next line, as Obsidian writes them; a
	 * blank line still goes where one line break would join two blocks (a paragraph under a list
	 * row, or `---` under a paragraph, which reads as a heading). A line break keeps how its line
	 * ended (`lineEnd`): `\`, two spaces, or in a list row a new line of its own.
	 */
	lineBreaks?: LineBreaks;
	/** How the file being written ends its lines and itself (`markdownFormat` of the file as it was read). A `\n` and one at the end when not given. */
	format?: MarkdownFormat;
};

/** What a file has round its text, which a page doesn't hold. */
export type MarkdownFormat = {
	/** How its lines end: Windows' `\r\n` when most of them do. */
	lineEnding: '\n' | '\r\n';
	/** True when it starts with a byte order mark. */
	bom: boolean;
	/** The new lines it ends with: none, one or more. */
	finalNewlines: number;
};

/** A file's line endings, byte order mark and last new lines, for `writeMarkdown` to write it back with (`format`). */
export function markdownFormat(file: string): MarkdownFormat {
	const windows = file.split('\r\n').length - 1;
	const all = file.split('\n').length - 1;
	return { lineEnding: windows * 2 > all ? '\r\n' : '\n', bom: file.startsWith('\uFEFF'), finalNewlines: (/(?:\r\n?|\n)*$/.exec(file)![0].replace(/\r\n?/g, '\n')).length };
}

const NONE: MarkdownMarkWriter = { open: '', close: '', rank: 1000 };

/** A `\` before a line's first character that isn't a space. */
const backslash = (line: string) => line.replace(/^(\s*)/, '$1\\');

type Piece = { text: string; marks: Mark[]; code: boolean; raw?: boolean } | { br: true; end: unknown };

/**
 * A line break as written: `br`, or where a block's line breaks are `\` and a new line, how the
 * line ended where it was read (`lineEnd`): `\`, spaces, or (with `eachLine`, in a block other
 * than a paragraph, where it would end the paragraph) a new line alone. Before a definition's line
 * (`defines`: `: what it means`) it's a new line alone in either.
 */
function lineEnd(end: unknown, br: string, block: Node, eachLine: boolean, defines: boolean): string {
	if (br !== '\\\n' || typeof end !== 'string') return br;
	if (/^ {2,}$/.test(end)) return end + '\n';
	return end === '' && ((eachLine && block.type.name !== 'paragraph') || defines) ? '\n' : br;
}

/**
 * Spaces typed at the start of a line, which Markdown would read as an indent (code, a nested
 * block) and leave out: the first is written as HTML writes one (`&#32;`). A single space, there by
 * accident, is left out.
 */
const keepIndent = (text: string): string =>
	text.trim() ? text.replace(/(^|\n)([ \t]+)(?=[^ \t\n])/g, (_, before: string, spaces: string) => before + (spaces === ' ' ? '' : (spaces[0] === '\t' ? '&#9;' : '&#32;') + spaces.slice(1))) : text;

/**
 * A block's inline content as Markdown. `br` is what a line break becomes: a backslash and a new
 * line, or `<br>` where a line can't break (a heading).
 */
function writeInline(block: Node, br: string, md: MarkdownWriter, rules: Rules, eachLine = false): string {
	const mw = (m: Mark) => rules.marks.get(m.type.name) ?? NONE;
	const sorted = (ms: readonly Mark[]) => [...ms].sort((a, b) => mw(a).rank - mw(b).rank);
	const flanked = (m: Mark) => !!mw(m).flanked;
	const children: Node[] = [];
	block.forEach((c) => children.push(c));
	const pieces: Piece[] = [];
	children.forEach((node, k) => {
		const write = rules.write.get(node.type.name);
		if (!node.isText) {
			if (!write && (node.type.name === 'hard_break' || node.type.spec.linebreakReplacement)) return void pieces.push({ br: true, end: node.attrs.lineEnd });
			// An inline node with no writer is written as its text.
			if (!write) return void pieces.push({ text: node.textContent, marks: sorted(node.marks), code: false });
			const text = write(node, md);
			// A piece that is a link of its own (a mention) can't sit inside one; a picture can (`linkable`: `[![a](b)](c)`).
			const marks = /\]\(/.test(text) && !node.type.spec.linkable ? node.marks.filter((m) => m.type.name !== 'link') : node.marks;
			return void pieces.push({ text, marks: sorted(marks), code: false, raw: true });
		}
		const ms = sorted(node.marks);
		const code = ms.some((m) => mw(m).span);
		const text = node.text ?? '';
		if (code) return void pieces.push({ text, marks: ms, code });
		// Spaces at the edge of a bold run go outside it, unless the bold goes on past them.
		const before = children[k - 1]?.marks ?? [];
		const after = children[k + 1]?.marks ?? [];
		// (one goes on only when everything round it does: a link that ends closes the bold inside it).
		const goesOn = (m: Mark, side: readonly Mark[]) => ms.every((o) => mw(o).rank > mw(m).rank || o.isInSet(side));
		const keep = (side: readonly Mark[]) => ms.filter((m) => !flanked(m) || goesOn(m, side));
		const lead = /^\s*/.exec(text)![0];
		const trail = text.length > lead.length ? /\s*$/.exec(text)![0] : '';
		const core = text.slice(lead.length, text.length - trail.length);
		if (lead) pieces.push({ text: lead, marks: core ? keep(before) : keep(before).filter((m) => !flanked(m) || goesOn(m, after)), code });
		if (core) pieces.push({ text: core, marks: ms, code });
		if (trail) pieces.push({ text: trail, marks: keep(after), code });
	});

	let out = '';
	/** What's written before `out`. Only the last few characters are looked at again, so a long block's text isn't gone through for each piece of it. */
	let done = '';
	const putBy = () => {
		if (out.length < 2048) return;
		let at = out.length - 64;
		// Not from within a run of backslashes, which are counted.
		while (at > 0 && out[at] === '\\') at--;
		done += out.slice(0, at);
		out = out.slice(at);
	};
	let stack: Mark[] = [];
	const open = (m: Mark) => {
		const o = mw(m).open;
		return typeof o === 'string' ? o : o(m);
	};
	const close = (m: Mark) => {
		const c = mw(m).close;
		return typeof c === 'string' ? c : c(m, md);
	};
	const closeTo = (n: number) => {
		while (stack.length > n) out += close(stack.pop()!);
	};
	/** A `!` written as text right before a `[` would read back as a picture (`![a](b)`): it's escaped. */
	const add = (next: string) => {
		if (next[0] === '[' && out.endsWith('!') && /(^|[^\\])(\\\\)*!$/.test(out)) out = out.slice(0, -1) + '\\!';
		out += next;
	};
	/** The last piece that isn't a line break: one after it ends no line, so it's a `<br>`. */
	let last = pieces.length - 1;
	while (last >= 0 && 'br' in pieces[last]) last--;
	const inTag = (ms: readonly Mark[]) => ms.some((m) => open(m).startsWith('<'));
	/** The last piece that `test`s true, or -1: whether one comes after piece `k`, for any `k`. */
	const lastWith = (test: (piece: Exclude<Piece, { br: true }>) => boolean) => {
		let k = pieces.length - 1;
		for (; k >= 0; k--) {
			const piece = pieces[k];
			if (!('br' in piece) && test(piece)) break;
		}
		return k;
	};
	let lastTag: number | undefined;
	let lastDollar: number | undefined;
	const textAfter = (k: number) => pieces.slice(k + 1).map((q) => ('br' in q ? '' : q.text)).join('');
	/** What's after this piece, for what in it could pair with something there. Text in a tag of its own (a color) keeps every tag escaped. */
	const contextOf = (text: string, k: number, ms: readonly Mark[]) => {
		let rest: string | undefined;
		const after = () => {
			// A table cell's paragraphs are written one by one onto one line: a tag there may end in the next.
			const inCell = br !== '\\\n' && block.type.name === 'paragraph';
			return textAfter(k) + (inCell || (lastTag ??= lastWith((q) => inTag(q.marks))) > k ? '</u></span></mark>' : '');
		};
		return {
			more: k < pieces.length - 1,
			highlighted: ms.some((m) => open(m) === '=='),
			dollarAfter: text.includes('$') && (lastDollar ??= lastWith((q) => q.text.includes('$'))) > k,
			tag: inTag(ms) ? undefined : (at: number) => readsAsMarkup(text + (rest ??= after()), at, md.schema),
		};
	};
	for (const [k, p] of pieces.entries()) {
		putBy();
		if ('br' in p) {
			closeTo(0);
			const next = pieces[k + 1];
			// A picture alone on the next line would be a block of its own: it stays on this one.
			out += k > last || (next && 'raw' in next && /^\[?!\[/.test(next.text)) ? '<br>' : lineEnd(p.end, br, block, eachLine, !!next && !('br' in next) && next.text.startsWith(': '));
			continue;
		}
		// Marks already open stay open (in the order they were opened); new ones open inside them.
		const fresh = sorted(p.marks.filter((m) => !m.isInSet(stack)));
		let want: Mark[];
		if (!p.code && !p.text.trim()) {
			// Spaces never open or reopen bold and the like: they keep what's open, or drop it.
			let n = 0;
			while (n < stack.length && stack[n].isInSet(p.marks)) n++;
			want = [...stack.slice(0, n), ...fresh.filter((m) => !flanked(m))];
		} else want = [...stack.filter((m) => m.isInSet(p.marks)), ...fresh];
		let same = 0;
		while (same < stack.length && same < want.length && stack[same].eq(want[same])) same++;
		closeTo(same);
		for (const m of want.slice(same)) {
			add(open(m));
			stack.push(m);
		}
		// Text that would read as the attribute block of the link before it (`[a](b){x=1}`) keeps its brace as text.
		if (!p.code && !p.raw && p.text[0] === '{' && /[)\]] ?$/.test(out) && attributesAt(p.text, 0)) out += '\\';
		// …and so does a parenthesis after what ends in a bracket (a footnote's number), which would make it a link.
		if (!p.code && !p.raw && p.text[0] === '(' && /(?:^|[^\\])\]$/.test(out)) out += '\\';
		// An `=` right inside a highlight (`==\=x==`) isn't part of its `==`.
		if (!p.code && !p.raw && p.text[0] === '=' && same < want.length && out.endsWith('==')) out += '\\';
		add(p.code ? codeSpan(p.text) : p.raw ? p.text : escapeText(p.text, contextOf(p.text, k, p.marks)));
		// A code span is written whole: close it straight away so the next piece opens its own.
		if (p.code) stack = stack.filter((m) => !mw(m).span);
	}
	closeTo(0);
	out = done + out;
	return br === '\\\n' ? keepIndent(out) : out;
}

/** Every line but an empty one moved in by `indent` spaces. */
export const indented = (text: string, indent: number) => {
	const pad = ' '.repeat(indent);
	return text
		.split('\n')
		.map((line) => (line ? pad + line : line))
		.join('\n');
};

/** Blocks after which a paragraph on the next line is a block of its own (after a list row it would be the row's text). */
const ENDS_ON_ITS_LINE = new Set(['paragraph', 'heading', 'horizontal_rule', 'code_block']);

/**
 * With `lineBreaks: 'paragraph'`, the blank lines between `prev` and `node`: the ones `node` was
 * read with (`gap`), else none between two paragraphs or tight blocks (a list's rows) and one
 * between others; and one where no blank line would join them (a paragraph under a list row, `---`
 * under a paragraph).
 */
function blankLines(prev: Node, node: Node, tight: boolean): number {
	const kept = typeof node.attrs.gap === 'number' && node.attrs.gap >= 0 ? Math.floor(node.attrs.gap) : null;
	const blanks = kept ?? (tight || (prev.type.name === 'paragraph' && node.type.name === 'paragraph') ? 0 : 1);
	if (blanks || tight) return blanks;
	const joins = node.type.name === 'paragraph' ? !ENDS_ON_ITS_LINE.has(prev.type.name) : node.type.name === 'horizontal_rule' && prev.type.name === 'paragraph';
	return joins ? 1 : 0;
}

/**
 * The blocks of a document (or a container): a blank line between blocks, none between tight ones
 * (with `eachLine`, the blank lines each was read with: blankLines), and a nested block indented to
 * where the blocks under the one it's nested in start (its rule's `column`, else two spaces in).
 * `only`: the ones to write, by their places, as if they were all there is.
 */
function writeBlocks(parent: Node, base: MarkdownWriter, rules: Rules, cache?: WeakMap<Node, string>, eachLine = false, looked: Looked = { page: false }, only?: readonly number[]): string {
	let out = '';
	/** The block written last. */
	let prev: Node | null = null;
	/** Per depth: where the blocks nested under the open block at that depth start. */
	const columns: number[] = [];
	const one = (index: number) => {
		const node = parent.child(index);
		const md: MarkdownWriter = { ...base, parent, index };
		const depth = Math.min(depthOf(node), columns.length);
		const indent = depth ? columns[depth - 1] : 0;
		const write = rules.write.get(node.type.name);
		const text = !write ? node.textContent : cache ? writeCached(node, base, parent, index, write, cache, looked) : write(node, md);
		// An empty paragraph isn't written: what's nested under it goes under the block above.
		if (!text) return;
		columns.length = depth;
		columns[depth] = indent + (rules.column.get(node.type.name)?.(node, md) ?? 2);
		if (prev) out += eachLine ? '\n'.repeat(1 + blankLines(prev, node, isTight(rules, node, md))) : isTight(rules, node, md) ? '\n' : '\n\n';
		out += indent ? indented(text, indent) : text;
		prev = node;
	};
	if (only) only.forEach(one);
	else for (let index = 0; index < parent.childCount; index++) one(index);
	return out;
}

/** Set when a writer reads something of the whole page (a reference's address): the block it's in is written every time. */
type Looked = { page: boolean };

/**
 * A block's Markdown from the cache, or written and kept there. Nodes never change, so a block
 * that is the same node is the same Markdown, unless its writer looked at where it sits (a list
 * row's number reads `md.parent` and `md.index`): that block is written every time.
 */
function writeCached(node: Node, base: MarkdownWriter, parent: Node, index: number, write: (node: Node, md: MarkdownWriter) => string, cache: WeakMap<Node, string>, looked: Looked): string {
	const hit = cache.get(node);
	if (hit !== undefined) return hit;
	let placed = false;
	const md: MarkdownWriter = {
		...base,
		get parent() {
			placed = true;
			return parent;
		},
		get index() {
			placed = true;
			return index;
		},
	};
	const before = looked.page;
	looked.page = false;
	const text = write(node, md);
	if (!placed && !looked.page) cache.set(node, text);
	looked.page ||= before;
	return text;
}

function writer(parent: Node, cache?: WeakMap<Node, string>, eachLine = false): { md: MarkdownWriter; rules: Rules; looked: Looked } {
	const schema = parent.type.schema;
	const rules = rulesOf(schema);
	let definitions: Map<string, Definition> | undefined;
	const looked: Looked = { page: false };
	const md: MarkdownWriter = {
		schema,
		inline: (block, br = '\\\n') => writeInline(block, br, md, rules, eachLine),
		blocks: (p) => writeBlocks(p, md, rules, cache, eachLine, looked),
		escapeLine(line) {
			const rule = rules.blocks.find((r) => r.starts([line], 0));
			return !rule ? line : rule.escape ? rule.escape(line) : backslash(line);
		},
		escape: escapeText,
		dest: linkDest,
		reference(label) {
			looked.page = true;
			return (definitions ??= definitionsIn(parent)).get(labelKey(label)) ?? null;
		},
		parent,
		index: 0,
		eachLine,
	};
	return { md, rules, looked };
}

/**
 * Writes a page's blocks one at a time (open.ts keeps the rest of its file as it was), each as the
 * whole page's writer has it. `doc` is the page as its rules prepare it.
 */
export function pageWriter(doc: Node, options: WriteOptions) {
	const eachLine = options.lineBreaks === 'paragraph';
	const { md, rules, looked } = writer(doc, options.cache, eachLine);
	const at = (index: number): MarkdownWriter => ({ ...md, parent: doc, index });
	const write = (node: Node, md: MarkdownWriter) => rules.write.get(node.type.name)?.(node, md) ?? node.textContent;
	return {
		/** The block's Markdown at no indent; `''` for one that isn't written. */
		text: (index: number): string => write(doc.child(index), at(index)),
		/** True when `node` in that place would be written the same, by a writer that looks only at the block. */
		alike(node: Node, index: number, text: string): boolean {
			let placed = node.type !== doc.child(index).type;
			const nowhere: MarkdownWriter = {
				...md,
				get parent() {
					placed = true;
					return doc;
				},
				get index() {
					placed = true;
					return index;
				},
			};
			return !placed && write(node, nowhere) === text && !placed;
		},
		/** Where blocks nested under it start, from its own start. */
		column: (index: number): number => rules.column.get(doc.child(index).type.name)?.(doc.child(index), at(index)) ?? 2,
		/** The blank lines between `prev`, the block written before it, and it. */
		blankLines(prev: Node, index: number): number {
			const tight = isTight(rules, doc.child(index), at(index));
			return eachLine ? blankLines(prev, doc.child(index), tight) : tight ? 0 : 1;
		},
		/** These blocks, as if they were the page's only ones. */
		blocks: (only: readonly number[]): string => writeBlocks(doc, md, rules, options.cache, eachLine, looked, only),
	};
}

/** Blocks (a document's, or a container's) as Markdown, with no new line at the end. A document's footnotes go last. `options`: WriteOptions. */
export function toMarkdown(parent: Node, options: WriteOptions = {}): string {
	const { md, rules } = writer(parent, options.cache, options.lineBreaks === 'paragraph');
	const top = parent.type === parent.type.schema.topNodeType;
	const ready = top ? rules.prepare.reduce((doc, prepare) => prepare(doc), parent) : parent;
	return md.blocks(ready);
}

/** A document as a Markdown page: ending in a new line (or as `format` says), or empty for an empty page. `options`: WriteOptions. */
export function writeMarkdown(doc: Node, options: WriteOptions = {}): string {
	const md = toMarkdown(doc, options);
	const { lineEnding, bom, finalNewlines } = options.format ?? { lineEnding: '\n', bom: false, finalNewlines: 1 };
	const text = md ? md + '\n'.repeat(finalNewlines) : '';
	return (bom ? '\uFEFF' : '') + (lineEnding === '\n' ? text : text.replace(/\n/g, lineEnding));
}

/** Blocks' Markdown kept by node for `writeMarkdownCached`, one per `lineBreaks`: a block lives as long as some document holds it. */
const blockCache = new WeakMap<Node, string>();
const lineCache = new WeakMap<Node, string>();

/**
 * `writeMarkdown`, writing again only the blocks that changed since an earlier call: an
 * editor's next document shares every untouched block node with the one before, so a save after
 * typing in one paragraph writes that paragraph (and any list row, whose number depends on its
 * neighbours). The same text as `writeMarkdown` gives. `toMarkdown(parent, { cache })` and
 * `writeMarkdown(doc, { cache })` take a cache of the caller's own (a WeakMap). `options`: as for `writeMarkdown`.
 */
export function writeMarkdownCached(doc: Node, options: Pick<WriteOptions, 'lineBreaks' | 'format'> = {}): string {
	const paragraphs = options.lineBreaks === 'paragraph';
	return writeMarkdown(doc, { cache: paragraphs ? lineCache : blockCache, lineBreaks: options.lineBreaks, format: options.format });
}
