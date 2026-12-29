/**
 * Markdown a page has no block for, kept as it is written: raw HTML, display math (`$$`), a
 * container directive's fences (`:::warning`), reference definitions (`[a]: https://…`) and front
 * matter. Each is a paragraph holding its source, line for line (a line break whose `lineEnd` is
 * `''` between two lines), nothing in it read as Markdown, and written back the same.
 *
 * One is known by its text alone, when it's read and when it's written: a paragraph that would read
 * back as itself this way is written as it stands, whoever typed it; any other has its first
 * character escaped, and one edited out of it keeps its lines (`editedVerbatim`). In a container (a toggle, a column) a fence or a `<details …>` is written as it
 * stands only with the one that ends it beside it, so it never ends (or swallows) the container.
 */
import type { Node, Schema } from 'prosemirror-model';
import type { MarkdownBlockRule, MarkdownWriter } from '../core/markdown';
import { depthOf } from '../model/depth';
import { rulesOf } from './rules';
import { escapeText, mathEnd, unescape } from './syntax';

/** Tags whose lines run to their closing one, blank lines and all. */
const RAW = /^<(pre|script|style|textarea)(?=[\s>]|$)/i;
/** The tags that start a block of HTML (CommonMark's list), which runs to a blank line. */
const BLOCK =
	/^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s>]|\/>|$)/i;
/** Any other tag alone on its line (`<img src="a.png">`, `<picture>`), but for the inline ones the page reads. */
const ALONE = /^<(?!\/?(?:u|span|mark|br)[\s/>])(?:[a-z][\w-]*(?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?|\/[a-z][\w-]*\s*)>\s*$/i;
/** A container directive's first line (`:::warning{title="x"}`, `::: tip`) and its last. */
export const CONTAINER_OPEN = /^ {0,3}:{3,}[ \t]*[A-Za-z{]/;
const CONTAINER_CLOSE = /^ {0,3}:{3,}[ \t]*$/;
/** A `<details>` or `</details>`, and one that ends on its own line. */
const DETAILS = /^ {0,3}<details(?=[\s>])/i;
const DETAILS_END = /<\/details>\s*$/i;

/** True for words that read as nothing but text (no tag, address or escape), so keeping them as written hides no formatting. */
const plainText = (text: string): boolean => !/[<$]|:\/\/|www\./i.test(text) && escapeText(text) === text;
/** A line that starts with a tag or a comment. */
const TAG_FIRST = /^\s*<[a-z!/?]/i;

/** `[label]: address "title"`, a reference's address. The address must look like one, so `[Note]: call Ann` stays text. */
const DEFINITION = /^ {0,3}\[(?!\^)((?:\\.|[^\\[\]])+)\]:[ \t]*(?:<([^<>]*)>|([^\s<]\S*))(?:[ \t]+("[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
const ADDRESS = /[/.#:?@]/;

export type Definition = { label: string; href: string; title: string | null };

/** The reference definition on this line, or null. */
export function definitionAt(line: string): Definition | null {
	const m = DEFINITION.exec(line);
	if (!m || !m[1].trim()) return null;
	const href = unescape(m[2] ?? m[3]);
	if (m[2] === undefined && !m[4] && !ADDRESS.test(href)) return null;
	return { label: m[1], href, title: m[4] ? m[4].slice(1, -1) : null };
}

/** A label as references are matched: any case, any run of spaces. */
export const labelKey = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase();

/** The first line at or after `from` that `ends`, or -1. */
const lineWith = (lines: readonly string[], from: number, ends: (line: string) => boolean): number => {
	for (let i = from; i < lines.length; i++) if (ends(lines[i])) return i;
	return -1;
};

/** How many lines from `at` are kept as they're written, as one paragraph; 0 when the line is anything else. */
export function verbatimLines(lines: readonly string[], at: number): number {
	const line = lines[at] ?? '';
	const s = line.replace(/^ {0,3}/, '');
	const c = s[0];
	if (c !== '<' && c !== '$' && c !== ':' && c !== '[') return 0;
	if (c === ':') return CONTAINER_OPEN.test(line) || CONTAINER_CLOSE.test(line) ? 1 : 0;
	// To the next blank line.
	const paragraph = () => {
		const end = lineWith(lines, at + 1, (l) => !l.trim());
		return (end < 0 ? lines.length : end) - at;
	};
	if (c === '$') {
		if (!s.startsWith('$$')) return 0;
		const own = s.trimEnd();
		if (own.length > 4 && own.endsWith('$$')) return own.indexOf('$$', 2) === own.length - 2 ? 1 : 0;
		if (own.indexOf('$$', 2) >= 0) return 0;
		const end = lineWith(lines, at + 1, (l) => !l.trim() || l.includes('$$'));
		const closing = end > 0 ? /^[^$]*\$\$([^$]*)$/.exec(lines[end]) : null;
		if (!closing) return 0;
		// Words on the closing line (`$$ (1)`, or what's being typed there) are kept with it, unless a
		// line between holds HTML, which only a formula with nothing after it keeps as written.
		if (closing[1].trim() && (!plainText(closing[1]) || lines.slice(at, end + 1).some((l) => TAG_FIRST.test(l)))) return 0;
		return end - at + 1;
	}
	if (c === '[') {
		// It can't come right under a line of text: there it's more of that text.
		if (at > 0 && lines[at - 1].trim() && lines[at - 1].trimStart()[0] !== '#') return 0;
		let n = 0;
		while (definitionAt(lines[at + n] ?? '')) n++;
		return n;
	}
	if (s.startsWith('<!--')) {
		const end = lineWith(lines, at, (l) => l.includes('-->'));
		return end < 0 ? 0 : end - at + 1;
	}
	const raw = RAW.exec(s);
	if (raw) {
		const end = lineWith(lines, at, (l) => /<\/(?:pre|script|style|textarea)>/i.test(l));
		return end < 0 ? paragraph() : end - at + 1;
	}
	// A `</details>` alone ends what's before it, and nothing more.
	if (/^<\/details>\s*$/i.test(s)) return 1;
	if (BLOCK.test(s)) return paragraph();
	return ALONE.test(s) && (at === 0 || !lines[at - 1].trim()) ? paragraph() : 0;
}

/** Lines as the paragraph that keeps them, or null in a schema that can't break a line. */
export function verbatimParagraph(schema: Schema, lines: readonly string[]): Node | null {
	const { paragraph, hard_break: br } = schema.nodes;
	if (!paragraph || (!br && lines.length > 1)) return null;
	const content: Node[] = [];
	lines.forEach((line, k) => {
		if (k) content.push(br.create('lineEnd' in (br.spec.attrs ?? {}) ? { lineEnd: '' } : null));
		if (line) content.push(schema.text(line));
	});
	return paragraph.create(null, content);
}

export const VERBATIM = 'verbatim';

export const verbatimRule: MarkdownBlockRule = {
	name: VERBATIM,
	// 25: after everything with a block of its own that starts the same way (a comment, columns, a
	// toggle, a footnote), before tables and lists.
	priority: 25,
	starts: (lines, at) => verbatimLines(lines, at) > 0,
	parse(lines, at, md) {
		const n = verbatimLines(lines, at);
		const node = n ? verbatimParagraph(md.schema, lines.slice(at, at + n)) : null;
		return node && { node, lines: n };
	},
};

/** How many lines of front matter a file starts with (`---`, its keys, `---`), or 0. */
export function frontMatterLines(lines: readonly string[]): number {
	if (!/^---[ \t]*$/.test(lines[0] ?? '') || !/^(?:#.*|["']?[\w-][^:]*:(?:[ \t].*)?)$/.test(lines[1] ?? '')) return 0;
	return lineWith(lines, 1, (l) => /^(?:---|\.\.\.)[ \t]*$/.test(l)) + 1;
}

/** A paragraph's source, line for line, or null when it holds more than text and line breaks. */
function sourceOf(node: Node): string | null {
	let source = '';
	for (let i = 0; i < node.childCount; i++) {
		const child = node.child(i);
		if (child.marks.length) return null;
		if (child.isText) source += child.text;
		else if (child.type.name === 'hard_break') source += '\n';
		else return null;
	}
	return source;
}

/** What a paragraph of these lines opens and leaves open, or closes: a directive's fence or a `<details …>`. */
function fenceOf(node: Node): { opens: boolean; kind: string } | null {
	const first = node.type.name === 'paragraph' ? node.firstChild : null;
	const text = first?.isText ? first.text! : '';
	if (CONTAINER_OPEN.test(text)) return { opens: true, kind: ':' };
	if (CONTAINER_CLOSE.test(text)) return { opens: false, kind: ':' };
	if (DETAILS.test(text)) return DETAILS_END.test(node.textContent) ? null : { opens: true, kind: '<' };
	return /^ {0,3}<\/details>\s*$/i.test(text) ? { opens: false, kind: '<' } : null;
}

const pairs = new WeakMap<Node, Set<Node>>();
/** The paragraphs of a container that open or close something the container also closes or opens. */
function paired(parent: Node): Set<Node> {
	let out = pairs.get(parent);
	if (out) return out;
	out = new Set();
	const open: { node: Node; kind: string }[] = [];
	for (let i = 0; i < parent.childCount; i++) {
		const node = parent.child(i);
		const fence = fenceOf(node);
		if (!fence) continue;
		if (fence.opens) open.push({ node, kind: fence.kind });
		else {
			const last = open[open.length - 1];
			if (last?.kind !== fence.kind || depthOf(last.node) !== depthOf(node)) continue;
			open.pop();
			out.add(last.node).add(node);
		}
	}
	pairs.set(parent, out);
	return out;
}

/** The paragraph's text as it stands, when that reads back as this same paragraph; else null (write it escaped). */
export function writeVerbatim(node: Node, md: MarkdownWriter): string | null {
	const text = node.firstChild?.isText ? node.firstChild.text! : '';
	if (!/^ {0,3}(?:[<[]|\$\$|:::|---)/.test(text)) return null;
	const source = sourceOf(node);
	if (source === null) return null;
	const lines = source.split('\n');
	if (text.startsWith('---')) return md.index === 0 && md.parent.type === md.parent.type.schema.topNodeType && frontMatterLines(lines) === lines.length ? source : null;
	if (verbatimLines(lines, 0) !== lines.length || rulesOf(md.schema).blocks.find((r) => r.starts(lines, 0))?.name !== VERBATIM) {
		// `</details>` has a rule of its own, which leaves it text.
		if (!/^ {0,3}<\/details>\s*$/i.test(source)) return null;
	}
	if (md.parent.type === md.parent.type.schema.topNodeType) return source;
	// A line further down that a container round it would take for a fence of its own.
	if (lines.some((line, k) => k && /^ {0,3}(?:`{3}|~{3}|:{3}|<\/?details[\s>])/i.test(line))) return null;
	return fenceOf(node) && !paired(md.parent).has(node) ? null : source;
}

/** A closing tag alone on its line, but for a container's own. */
const CLOSING = /^ {0,3}<\/(?!details|summary)([a-z][\w-]*)\s*>\s*$/i;

/** True when these lines open a tag of this name, as a tag and not as text (`\<div>`), and don't close it. */
function opened(lines: readonly string[], name: string): boolean {
	let open = 0;
	for (const [tag, end, found] of lines.join('\n').matchAll(/\\?<(\/?)([a-z][\w-]*)/gi)) if (tag[0] !== '\\' && found.toLowerCase() === name.toLowerCase()) open += end ? -1 : 1;
	return open > 0;
}

/**
 * The lines of a paragraph that was raw HTML or math when it was read (each of its line breaks a new
 * line alone) and was edited until it no longer reads as that (`Text<div>`): each on a line of its
 * own, with no `\` at its end for another app to show. `escaped` gives lines as text. A formula that
 * needs no escape is written as it stands, and a closing tag still closes the one before it; a tag
 * that opens a line stays escaped, since the page can't tell one that was typed from one the file
 * had. Null for any other paragraph, and where a new line alone reads as a space (`eachLine` off):
 * without the `\`, the page would come back with these lines run together.
 */
export function editedVerbatim(node: Node, md: MarkdownWriter, escaped: (lines: string[]) => string[]): string | null {
	const source = md.eachLine ? sourceOf(node) : null;
	if (!source?.includes('\n') || !/\$\$|<\/?[a-z]/i.test(source)) return null;
	for (let i = 0; i < node.childCount; i++) if (!node.child(i).isText && node.child(i).attrs.lineEnd !== '') return null;
	const lines = source.split('\n');
	// One that still reads as HTML or math was escaped for what it's in (`writeVerbatim`).
	if (verbatimLines(lines, 0) === lines.length || lines.some((line) => !line.trim())) return null;
	const at = source.indexOf('$$');
	const formula = at >= 0 && source.split('$').length === 5 && mathEnd(lines.join(' '), at) > 0;
	if (formula && lines.every((line, k) => line.trim() === line && md.escape(line) === line && escaped(lines)[k] === line)) return source;
	if (!/<\/?[a-z]/i.test(source)) return null;
	const written = md.inline(node).split('\n');
	if (written.length !== lines.length) return null;
	// Before a definition's line (`: what it means`) the writer ends a line with no `\`.
	const text = written.map((line, k) => (k < lines.length - 1 && !lines[k + 1].startsWith(': ') ? line.replace(/\\$/, '') : line));
	const out: string[] = [];
	let closed = false;
	for (const [k, line] of escaped(text).entries()) {
		const name = CLOSING.exec(text[k])?.[1];
		const closes = !!name && opened(out, name);
		closed ||= closes;
		out.push(closes ? text[k] : line);
		// A closing tag starts HTML that runs to the next blank line, where an escape would show as a `\`.
		if (closed && out[k] !== lines[k]) return null;
	}
	return out.join('\n');
}

/** The reference definitions among these blocks, by label. */
export function definitionsIn(parent: Node): Map<string, Definition> {
	const out = new Map<string, Definition>();
	parent.forEach((node) => {
		if (node.type.name !== 'paragraph' || node.firstChild?.text?.trimStart()[0] !== '[') return;
		const lines = sourceOf(node)?.split('\n') ?? [];
		if (lines.length && lines.every(definitionAt)) for (const line of lines) addDefinition(out, line);
	});
	return out;
}

/** Keeps the definition on this line, unless its label has one already (the first counts). */
export function addDefinition(all: Map<string, Definition>, line: string): void {
	const def = definitionAt(line);
	if (def && !all.has(labelKey(def.label))) all.set(labelKey(def.label), def);
}
