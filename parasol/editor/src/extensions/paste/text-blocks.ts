/**
 * Pasted Markdown text as blocks. The paste reads what is paste-shaped itself (code fences with
 * their language, pipe tables, `<details>` toggles, and lists however they were typed or
 * indented: list-text.ts) and hands every other run of lines to the document reader,
 * `markdownToNodes` (markdown/parse.ts).
 *
 * Tables and toggles need nodes this schema may not have (`table`, `toggle`), so without them a
 * table pastes as a line per row and a toggle as its summary followed by its blocks.
 */
import type { Node as PMNode, Schema } from 'prosemirror-model';
import { inlineMarkdown, markdownToNodes } from '../../markdown/parse';
import { MAX_NESTING } from '../../markdown/syntax';
import { DETAILS_OPEN, isTableDelimiter, listLine } from './detect';
import { listRows, listRunLength } from './list-text';

type Read = { nodes: PMNode[]; next: number };

/** A fence (``` or ~~~, three or more) to its closing fence, as a code block with its language. */
function readFence(lines: string[], i: number, schema: Schema): Read | null {
	const open = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]);
	if (!open) return null;
	const [, fence, lang] = open;
	const body: string[] = [];
	let j = i + 1;
	for (; j < lines.length; j++) {
		if (new RegExp(`^\\s*${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(lines[j])) break;
		body.push(lines[j]);
	}
	const type = schema.nodes.code_block;
	const attrs = lang && type.spec.attrs && 'language' in type.spec.attrs ? { language: lang.toLowerCase() } : null;
	const text = body.join('\n');
	return { nodes: [type.create(attrs, text ? schema.text(text) : null)], next: j + 1 };
}

/** A table row's cells, `\|` kept as a bar. */
export function tableCells(line: string): string[] {
	const t = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
	return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function tableNode(rows: string[][], aligns: (string | null)[], schema: Schema): PMNode | null {
	const { table, table_row: row, table_cell: cell, table_header: header, paragraph } = schema.nodes;
	if (!table || !row || !cell) return null;
	const width = Math.max(...rows.map((r) => r.length));
	try {
		return table.createChecked(
			null,
			rows.map((cells, r) =>
				row.createChecked(
					null,
					Array.from({ length: width }, (_, c) => {
						const type = r === 0 && header ? header : cell;
						const attrs = aligns[c] && type.spec.attrs && 'align' in type.spec.attrs ? { align: aligns[c] } : null;
						const text = inlineMarkdown(cells[c] ?? '', schema);
						return type.createAndFill(attrs, type.contentMatch.matchType(paragraph) ? paragraph.create(null, text) : text)!;
					}),
				),
			),
		);
	} catch {
		return null;
	}
}

/** A pipe table: a header row, its delimiter row, and the rows under it. */
function readTable(lines: string[], i: number, schema: Schema): Read | null {
	if (!lines[i].includes('|') || i + 1 >= lines.length || !isTableDelimiter(lines[i + 1])) return null;
	const aligns = tableCells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
	const rows = [tableCells(lines[i])];
	let j = i + 2;
	for (; j < lines.length && lines[j].includes('|') && lines[j].trim(); j++) rows.push(tableCells(lines[j]));
	const table = tableNode(rows, aligns, schema);
	// No table node: a line per row, its cells apart.
	const nodes = table ? [table] : rows.map((cells) => schema.nodes.paragraph.create(null, inlineMarkdown(cells.join(' | '), schema)));
	return { nodes, next: j };
}

/** A `<details>` toggle to its `</details>`, nested ones inside it. */
function readDetails(lines: string[], i: number, schema: Schema, nested: number): Read | null {
	const first = nested < MAX_NESTING && DETAILS_OPEN.exec(lines[i]);
	if (!first) return null;
	let depth = 0;
	let j = i;
	for (; j < lines.length; j++) {
		depth += (lines[j].match(/<details(\s[^>]*)?>/gi) ?? []).length - (lines[j].match(/<\/details>/gi) ?? []).length;
		if (depth <= 0) break;
	}
	const whole = lines.slice(i, j + 1).join('\n');
	const inner = whole.replace(DETAILS_OPEN, '').replace(/<\/details>\s*$/i, '');
	const summary = /^\s*<summary>([\s\S]*?)<\/summary>/i.exec(inner);
	const title = (summary?.[1] ?? '').trim();
	const body = textToBlocks((summary ? inner.slice(summary.index + summary[0].length) : inner).trim(), schema, nested + 1) ?? [];
	const { toggle, toggle_summary: head, paragraph } = schema.nodes;
	const titleNode = (head ?? paragraph).create(null, inlineMarkdown(title, schema));
	if (toggle && head) {
		try {
			const open = toggle.spec.attrs && 'open' in toggle.spec.attrs ? { open: false } : null;
			return { nodes: [toggle.createChecked(open, [titleNode, ...(body.length ? body : [paragraph.create()])])], next: j + 1 };
		} catch {
			/* a toggle shaped otherwise: as blocks below */
		}
	}
	return { nodes: [...(title ? [paragraph.create(null, inlineMarkdown(title, schema))] : []), ...body], next: j + 1 };
}

/** Markdown text as blocks of `schema`, or null when there is nothing in it. `nested`: how many toggles it is inside. */
export function textToBlocks(text: string, schema: Schema, nested = 0): PMNode[] | null {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const out: PMNode[] = [];
	let rest: string[] = [];
	const flush = () => {
		if (rest.some((l) => l.trim())) out.push(...(markdownToNodes(rest.join('\n'), schema) ?? []));
		rest = [];
	};
	for (let i = 0; i < lines.length; ) {
		const read = readFence(lines, i, schema) ?? readTable(lines, i, schema) ?? readDetails(lines, i, schema, nested);
		if (read) {
			flush();
			out.push(...read.nodes);
			i = read.next;
		} else if (listLine(lines[i]) && schema.nodes.flat_list_item) {
			flush();
			const n = listRunLength(lines, i);
			out.push(...listRows(lines.slice(i, i + n), schema));
			i += n;
		} else rest.push(lines[i++]);
	}
	flush();
	return out.length ? out : null;
}
