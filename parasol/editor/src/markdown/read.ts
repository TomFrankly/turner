/**
 * Markdown in: lines become blocks by the schema's block rules (a paragraph when none takes a
 * line), and a block's text becomes inline nodes by its inline rules. A block indented past the
 * block above it is nested under it: one deeper than the nearest block above with less
 * indent, its rule reading its lines with that indent taken off. What the rules are is the
 * extensions' business (rules.ts); this is the loop that runs them.
 *
 * Each block and inline case lives in the extension that owns its node or mark. It takes
 * what the writer writes and the Markdown people type by hand. What the schema can't hold comes in
 * as text. No DOM or Svelte: this loads in Node.
 */
import type { Mark, Node, Schema } from 'prosemirror-model';
import type { MarkdownInlineReader, MarkdownReader } from '../core/markdown';
import { depthOf, withDepth } from '../model/depth';
import { rulesOf, type Rules } from './rules';
import { bracketClose, delimClose, linkAt, mathEnd, MAX_NESTING, PUNCT, unescape } from './syntax';
import { addDefinition, frontMatterLines, labelKey, verbatimLines, verbatimParagraph, type Definition } from './verbatim';

/**
 * How a single line break between two lines of text reads. `space` (the default): the lines are one
 * paragraph, joined by a space, as Markdown reads them. `paragraph`: each line is a paragraph of its
 * own and a block's next line (a list row's) is a line break in it, as Obsidian shows a vault whose
 * Strict line breaks setting is off (its default), where notes have one line break between
 * paragraphs. A line that ends in a line break (`\` or two spaces) goes on to the next in both.
 */
export type LineBreaks = 'space' | 'paragraph';

/** How Markdown is read. */
export type ReadOptions = {
	/**
	 * How a single line break reads (LineBreaks). With `paragraph`, each block keeps the blank lines
	 * before it (`gap`) and each line break how its line ended (`lineEnd`), so `writeMarkdown` with
	 * the same `lineBreaks` writes the page back as it was read.
	 */
	lineBreaks?: LineBreaks;
};

/** A character the lines don't hold, to stand for a line's end in joined text until it becomes a `hard_break` that keeps how (`lineEnd`). */
function lineEndFor(lines: string[]): string {
	let code = 0xe000;
	while (lines.some((l) => l.includes(String.fromCharCode(code)))) code++;
	return String.fromCharCode(code);
}

/** The addresses a file gives its references (`[a]: https://…`), outside its code. */
export function definitionsOf(lines: string[]): Map<string, Definition> {
	const all = new Map<string, Definition>();
	let fence = '';
	for (const [k, line] of lines.entries()) {
		const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (fence) {
			if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = '';
		} else if (mark) fence = mark[1];
		else if (line.trimStart()[0] === '[') for (let n = verbatimLines(lines, k); n > 0; n--) addDefinition(all, lines[k + n - 1]);
	}
	return all;
}

/** `[text][label]`, `[label][]` or `[label]` with its `[` at `i`, when the file gives that label an address. Every label looked for goes in `looked`. */
function referenceAt(s: string, i: number, all: Map<string, Definition>, looked?: Set<string>) {
	const close = all.size || looked ? bracketClose(s, i) : -1;
	if (close < 0) return null;
	const label = s.slice(i + 1, close);
	const second = s[close + 1] === '[' ? bracketClose(s, close + 1) : -1;
	const own = second > 0 ? s.slice(close + 2, second) : '';
	const key = labelKey(own || label);
	looked?.add(key);
	const def = all.get(key);
	return def ? { label, href: def.href, ...(def.title && { title: def.title }), end: (second > 0 ? second : close) + 1, ref: own || label } : null;
}

function reader(schema: Schema, rules: Rules, options: ReadOptions = {}, refs = new Map<string, Definition>(), looked?: Set<string>): MarkdownReader {
	const eachLine = options.lineBreaks === 'paragraph';
	// A file read in parts is already in its blocks.
	let nested = looked ? 1 : 0;
	const md: MarkdownReader = {
		schema,
		blocks: (lines) => {
			if (nested >= MAX_NESTING) return lines.filter((l) => l.trim()).map((l) => schema.nodes.paragraph.create(null, schema.text(l.trim())));
			nested++;
			try {
				return readBlocks(lines, md, rules, eachLine);
			} finally {
				nested--;
			}
		},
		inline: (text, marks = []) => readInline(text, marks, md, rules),
		text: (lines) => {
			if (!eachLine && !lines.some((l, k) => k && DEFINES.test(l))) return md.inline(joinLines(lines));
			const ends: string[] = [];
			const mark = lineEndFor(lines);
			return withLineEnds(md.inline(joinLines(lines, mark, ends, eachLine)), mark, ends, schema);
		},
		blockAt: (lines, at) => rules.blocks.find((r) => r.starts(lines, at))?.name ?? null,
		link: (text, at) => linkAt(text, at) ?? referenceAt(text, at, refs, looked),
		bracketClose,
		unescape,
	};
	return md;
}

/** How a line ends in a line break: `\\` (an odd number of them) or two spaces or more, as written; else null. */
function breakAtEnd(line: string): string | null {
	const slashes = /\\+$/.exec(line)?.[0].length ?? 0;
	if (slashes % 2 === 1) return '\\';
	return / {2,}$/.exec(line)?.[0] ?? null;
}

/** A definition's line under its term (`: what it means`): a line of its own in any reading. */
const DEFINES = /^[ \t]*:[ \t]/;

/** A line without the spaces and tabs at its start (`start`) or end; a no-break space is text. */
const trimLine = (line: string, end: boolean) => line.replace(end ? /[ \t\f\v]+$/ : /^[ \t\f\v]+/, '');

/**
 * The lines of one paragraph (or list row) as one line: `\` or two spaces at a line's end is a
 * `<br>`. With `ends`, some line ends become `mark`, how each ended going in `ends` (`''` for a bare
 * one): every one when `each` (`lineBreaks: 'paragraph'`), else those before a definition's line.
 */
function joinLines(lines: string[], mark = '', ends?: string[], each = false): string {
	let joined = '';
	lines.forEach((raw, k) => {
		const line = trimLine(raw, false);
		if (k === lines.length - 1) return void (joined += trimLine(line, true));
		const end = breakAtEnd(line);
		const text = end === '\\' ? line.slice(0, -1) : trimLine(line, true);
		if (ends && (each || (end === null && DEFINES.test(lines[k + 1])))) {
			ends.push(end ?? '');
			joined += text + mark;
		} else joined += text + (end ? '<br>' : ' ');
	});
	return joined;
}

/** Inline nodes with each `mark` in their text a `hard_break` that keeps how its line ended (`lineEnd`). */
function withLineEnds(nodes: Node[], mark: string, ends: string[], schema: Schema): Node[] {
	if (!ends.length) return nodes;
	const br = schema.nodes.hard_break;
	let n = 0;
	const out: Node[] = [];
	for (const node of nodes) {
		if (!node.isText || !node.text!.includes(mark)) {
			// One the inline rules took whole (a picture's alt text): a space, as a line's end reads in Markdown.
			out.push(node.isText ? node : node.type.create(JSON.parse(JSON.stringify(node.attrs).replaceAll(mark, ' ')), node.content, node.marks));
			continue;
		}
		node.text!.split(mark).forEach((part, k) => {
			if (k) {
				const end = ends[n++] ?? '';
				out.push(br ? br.create('lineEnd' in (br.spec.attrs ?? {}) ? { lineEnd: end } : null) : schema.text(' '));
			}
			if (part) out.push(schema.text(part, node.marks));
		});
	}
	return out;
}

/** Inline Markdown as text and inline nodes, each carrying `active` plus the marks found. */
function readInline(s: string, active: readonly Mark[], md: MarkdownReader, rules: Rules, nested = 0): Node[] {
	if (nested > MAX_NESTING) return s ? [md.schema.text(s, active)] : [];
	const out: Node[] = [];
	let text = '';
	const flush = () => {
		if (text) out.push(md.schema.text(text, active));
		text = '';
	};
	const here: MarkdownInlineReader = {
		...md,
		marks: active,
		wrap: (inner, mark) => readInline(inner, mark.addToSet(active), md, rules, nested + 1),
		closer: delimClose,
	};

	for (let i = 0; i < s.length; ) {
		const c = s[i];
		const math = c === '$' || c === '\\' ? mathEnd(s, i) : -1;
		if (math > 0) {
			text += s.slice(i, math);
			i = math;
			continue;
		}
		if (c === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1])) {
			text += s[i + 1];
			i += 2;
			continue;
		}
		// A space written so a line's indent stays text (write.ts keepIndent).
		const space = c === '&' ? /^&#(?:32|9);/.exec(s.slice(i, i + 5)) : null;
		if (space) {
			text += space[0] === '&#9;' ? '\t' : ' ';
			i += space[0].length;
			continue;
		}
		let took = false;
		for (const rule of rules.inline.get(c) ?? []) {
			const got = rule.parse(s, i, here);
			if (!got) continue;
			if (got.nodes) {
				flush();
				out.push(...got.nodes);
			}
			if (got.text) text += got.text;
			i += Math.max(1, got.length);
			took = true;
			break;
		}
		if (took) continue;
		text += c;
		i++;
	}
	flush();
	return out;
}

/** True for a line of nothing but spaces and tabs (a no-break space is text). */
export const isBlank = (line: string) => !/[^ \t\f\v]/.test(line);

/** How far in a line starts: its leading spaces, a tab as four. */
export function indentOf(line: string): number {
	let width = 0;
	for (const c of line) {
		if (c === ' ') width++;
		else if (c === '\t') width += 4;
		else break;
	}
	return width;
}

/** The line with up to `indent` of its leading spaces (a tab as four) taken off. */
function dedent(line: string, indent: number): string {
	let width = 0;
	let k = 0;
	while (k < line.length && width < indent && (line[k] === ' ' || line[k] === '\t')) width += line[k++] === '\t' ? 4 : 1;
	return line.slice(k);
}

/**
 * One block at `lines[at]`: what its rule (or a paragraph) makes of it, and how many lines it took.
 * With `eachLine`, a paragraph is one line, and the lines after one that ends in a line break.
 */
function readBlock(lines: string[], at: number, md: MarkdownReader, rules: Rules, eachLine = false): { nodes: Node[]; lines: number } {
	for (const rule of rules.blocks) {
		if (!rule.starts(lines, at)) continue;
		const got = rule.parse(lines, at, md);
		if (!got) continue;
		return { nodes: got.node ? (Array.isArray(got.node) ? got.node : [got.node]) : [], lines: Math.max(1, got.lines) };
	}
	// A paragraph: lines up to a blank one or one that starts a block.
	const para: string[] = [lines[at]];
	let i = at + 1;
	for (; i < lines.length && !isBlank(lines[i]) && !md.blockAt(lines, i) && !/^ {0,3}={2,}[ \t]*$/.test(lines[i]) && (!eachLine || breakAtEnd(lines[i - 1].trimStart()) !== null); i++) para.push(lines[i]);
	const content = md.text(para);
	const { paragraph, heading } = md.schema.nodes;
	// A line of `=` or `-` under it makes it a heading.
	const under = heading && content.length ? /^ {0,3}(?:(={2,})|-{3,})[ \t]*$/.exec(lines[i] ?? '') : null;
	if (under) return { nodes: [heading.create({ level: under[1] ? 1 : 2 }, content)], lines: i - at + 1 };
	return { nodes: content.length && paragraph ? [paragraph.create(null, content)] : [], lines: i - at };
}

/** The block with `gap`, the blank lines before it as read, where its type keeps them. */
const withGap = (node: Node, gap: number): Node => ('gap' in (node.type.spec.attrs ?? {}) && node.attrs.gap !== gap ? node.type.create({ ...node.attrs, gap }, node.content, node.marks) : node);

/**
 * Code marked by its indent: four spaces or more past the block above, which isn't a list row (or
 * eight past a row's, and nothing a row could hold), up to a line indented less. Null for any other line.
 */
function indentedCode(lines: string[], at: number, indent: number, open: number[], out: Node[], md: MarkdownReader): { node: Node; next: number } | null {
	const type = md.schema.nodes.code_block;
	const above = [...open].reverse().find((n) => n < indent) ?? 0;
	const row = out[out.length - 1]?.type.name === 'flat_list_item';
	const from = above + (row ? 8 : 4);
	if (!type || indent < from || (row && md.blockAt([lines[at].trimStart()], 0))) return null;
	let next = at + 1;
	for (let i = next; i < lines.length && (isBlank(lines[i]) || indentOf(lines[i]) >= from); i++) if (!isBlank(lines[i])) next = i + 1;
	const text = lines.slice(at, next).map((line) => dedent(line, from)).join('\n');
	const depth = open.filter((n) => n <= above).length;
	return { node: withDepth(type.create(null, md.schema.text(text)), out.length ? depth : 0), next };
}

/** Which of the lines to read, for a file read in parts (`readPart`): `at` is called before each block and blank line, with how many blocks there are. */
type Part = { from: number; until: number; under: boolean; at(line: number, blocks: number): void };

/** A run of lines indented by `indent` or more, up to line `end`, with that taken off: `lines`, from line `at` on. */
type Inside = { indent: number; at: number; end: number; lines: string[] };

/**
 * The lines an indented block at line `i` reads from: its own, up to the first one indented less,
 * with its indent off. A block's lines are the rest of those the one before it in the same run had,
 * so `runs` keeps them: a long list under one row is gone through once, not once for each row.
 */
function linesInside(runs: Inside[], lines: string[], i: number, indent: number): string[] {
	while (runs.length && (runs[runs.length - 1].end <= i || runs[runs.length - 1].indent > indent)) runs.pop();
	const run = runs[runs.length - 1];
	if (run?.indent === indent) {
		if (i - run.at === 1) run.lines.shift();
		else run.lines.splice(0, i - run.at);
		run.at = i;
		return run.lines;
	}
	let end = i + 1;
	while (end < lines.length && (isBlank(lines[end]) || indentOf(lines[end]) >= indent)) end++;
	const inside = lines.slice(i, end).map((line) => dedent(line, indent));
	runs.push({ indent, at: i, end, lines: inside });
	return inside;
}

function readBlocks(lines: string[], md: MarkdownReader, rules: Rules, eachLine = false, part?: Part): Node[] {
	const out: Node[] = [];
	const runs: Inside[] = [];
	/** The indents of the blocks above that are still open (the ones a block can nest under), outermost first. */
	const open: number[] = [];
	/** Blank lines since the last block. */
	let blank = 0;
	/** The blocks read, each with the blank lines before it kept when `eachLine` (none before the first). */
	const add = (nodes: Node[]) => {
		const gap = blank;
		blank = 0;
		if (eachLine && (out.length || part?.under) && nodes.length) nodes = [withGap(nodes[0], gap), ...nodes.slice(1)];
		out.push(...nodes);
	};
	const until = part?.until ?? lines.length;
	let i = part?.from ?? 0;
	while (i < until) {
		part?.at(i, out.length);
		if (isBlank(lines[i])) {
			blank++;
			i++;
			continue;
		}
		const indent = indentOf(lines[i]);
		const code = indent >= 4 && (blank || !out.length || !eachLine) ? indentedCode(lines, i, indent, open, out, md) : null;
		if (code) {
			add([code.node]);
			i = code.next;
			continue;
		}
		while (open.length && open[open.length - 1] >= indent) open.pop();
		const depth = open.length;
		open.push(indent);
		if (!indent) {
			const got = readBlock(lines, i, md, rules, eachLine);
			add(got.nodes);
			i += got.lines;
			continue;
		}
		const got = readBlock(linesInside(runs, lines, i, indent), 0, md, rules, eachLine);
		add(got.nodes.map((node) => withDepth(node, depth + depthOf(node))));
		i += got.lines;
	}
	if (part) return part.at(i, out.length), out;
	return rules.settle.reduce((blocks, settle) => settle(blocks), out);
}

/** The blocks one step of the reader made (one, but for a rule that makes several, and none for a line it leaves out), the lines it took, and the labels its text could be references to. */
export type Piece = { from: number; to: number; nodes: Node[]; labels: ReadonlySet<string> | null };

/**
 * Reads the lines of a file from `from` to `until` (each the first line of a block that isn't
 * indented) as the whole file's reader does: the rules still see the lines around them. `under`:
 * something is above them. The blocks are as read, not looked over together (`settle`); `end` is
 * the line reading stopped at, past `until` when the last block took more.
 */
export function readPart(lines: string[], schema: Schema, options: ReadOptions, refs: Map<string, Definition>, from: number, until: number, under: boolean): { pieces: Piece[]; end: number } {
	const rules = rulesOf(schema);
	const looked = new Set<string>();
	const steps: { line: number; blocks: number; labels: ReadonlySet<string> | null }[] = [];
	const at = (line: number, blocks: number) => {
		steps.push({ line, blocks, labels: looked.size ? new Set(looked) : null });
		looked.clear();
	};
	const nodes = readBlocks(lines, reader(schema, rules, options, refs, looked), rules, options.lineBreaks === 'paragraph', { from, until, under, at });
	const pieces: Piece[] = [];
	for (let k = 1; k < steps.length; k++) {
		const [a, b] = [steps[k - 1], steps[k]];
		if (!isBlank(lines[a.line])) pieces.push({ from: a.line, to: Math.min(b.line, lines.length), nodes: nodes.slice(a.blocks, b.blocks), labels: b.labels });
	}
	return { pieces, end: Math.min(steps[steps.length - 1]?.line ?? from, lines.length) };
}

/** A file's lines, its byte order mark left out (`markdownFormat` tells of it). */
export const splitLines = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');

/** Markdown text as blocks of `schema` (by its extensions' rules), or null when there are none. `options`: how it reads (ReadOptions). */
export function markdownToNodes(text: string, schema: Schema, options: ReadOptions = {}): Node[] | null {
	const lines = splitLines(text);
	const blocks = reader(schema, rulesOf(schema), options, definitionsOf(lines)).blocks(lines);
	return blocks.length ? blocks : null;
}

/**
 * One paragraph's inline Markdown (a list row's text, a table cell, a toggle's summary) as text and
 * inline nodes of `schema`, by its inline rules. Nothing is read as a block: `# x` and `1. x` stay
 * text as written. Lines are joined as a paragraph's are (`\` or two spaces at a line's end is a
 * line break), and spaces at either end are dropped.
 */
export function inlineMarkdown(text: string, schema: Schema): Node[] {
	return text ? reader(schema, rulesOf(schema)).text(splitLines(text)) : [];
}

/**
 * A Markdown page as a document of `schema`. Empty Markdown is an empty page (one empty paragraph).
 * Pictures and links keep their addresses as written, whatever a page can do with them; only a
 * `javascript:` link (or a `data:` one) is left as its text, and such a picture as its line.
 * `options`: how it reads (ReadOptions); `{ lineBreaks: 'paragraph' }` reads a note from an
 * Obsidian vault as Obsidian shows it, for `writeMarkdown` with the same option to write back.
 */
export function fromMarkdown(text: string, schema: Schema, options: ReadOptions = {}): Node {
	const lines = splitLines(text);
	// Front matter is a file's own, so only here: a paragraph holding it as written.
	const front = frontMatterLines(lines);
	const matter = front ? verbatimParagraph(schema, lines.slice(0, front)) : null;
	let blocks = markdownToNodes(matter ? lines.slice(front).join('\n') : text, schema, options) ?? (matter ? [] : [schema.nodes.paragraph.create()]);
	if (matter) {
		const next = lines.findIndex((line, k) => k >= front && !isBlank(line));
		if (blocks.length && options.lineBreaks === 'paragraph') blocks = [withGap(blocks[0], next - front), ...blocks.slice(1)];
		blocks = [matter, ...blocks];
	}
	// The page as it will be written (footnotes' text last, as Markdown's readers draw it), so a
	// footnote written mid-page shows at the end, where saving puts it.
	return rulesOf(schema).prepare.reduce((doc, prepare) => prepare(doc), schema.topNodeType.create(null, blocks));
}

/** True when the tag at `at` in a line of Markdown reads as something the page has (a color, underline, a line break) rather than as text. */
export function readsAsMarkup(text: string, at: number, schema: Schema): boolean {
	const rules = rulesOf(schema);
	const md = reader(schema, rules);
	const here: MarkdownInlineReader = { ...md, marks: [], wrap: () => [], closer: delimClose };
	return (rules.inline.get('<') ?? []).some((rule) => !!rule.parse(text, at, here));
}
