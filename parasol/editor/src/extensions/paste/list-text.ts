/**
 * Rows typed or copied as text: `- a`, `1) a`, `• a`, `☐ a` and their indents, as flat list rows.
 * Depth comes from the indents, not from a fixed unit: a row is one level under the nearest row
 * above it that is indented less, so tabs, two or four spaces, and the three a `1. ` row's
 * children take all read the same, a list indented throughout starts at the top, and depth never
 * jumps more than a level. A line indented under a row, with no marker, carries on its text.
 */
import type { Node as PMNode, Schema } from 'prosemirror-model';
import { inlineMarkdown } from '../../markdown/parse';
import { indentOf, listLine, type ListLine } from './detect';

/** How many lines from `start` are one list: rows, lines carrying on a row, and blank lines between rows. */
export function listRunLength(lines: string[], start: number): number {
	let i = start;
	let last = start;
	let rowIndent = -1;
	for (; i < lines.length; i++) {
		const line = lines[i];
		const row = listLine(line);
		if (row) {
			rowIndent = row.indent;
			last = i;
			continue;
		}
		if (!line.trim()) continue;
		// Text indented under the row above carries on that row.
		if (rowIndent >= 0 && last === i - 1 && indentOf(line) > rowIndent) {
			last = i;
			continue;
		}
		break;
	}
	return last - start + 1;
}

/** Each indent's depth: one under the nearest line above indented less, so depth never jumps a level. */
export function depthsOf(indents: number[]): number[] {
	const open: number[] = [];
	return indents.map((indent) => {
		while (open.length && indent < open[open.length - 1]) open.pop();
		if (open.length && indent === open[open.length - 1]) open.pop();
		open.push(indent);
		return open.length - 1;
	});
}

/** The rows of a list's lines, each with its depth (from 0), carried-on lines joined to their row. */
export function readRows(lines: string[]): (ListLine & { depth: number })[] {
	const rows: ListLine[] = [];
	for (const line of lines) {
		if (!line.trim()) continue;
		const row = listLine(line);
		if (row) rows.push(row);
		else if (rows.length) rows[rows.length - 1] = { ...rows[rows.length - 1], text: `${rows[rows.length - 1].text} ${line.trim()}` };
	}
	const depths = depthsOf(rows.map((r) => r.indent));
	return rows.map((row, i) => ({ ...row, depth: depths[i] }));
}

/** A list's lines as flat list rows of `schema`. */
export function listRows(lines: string[], schema: Schema): PMNode[] {
	const type = schema.nodes.flat_list_item;
	if (!type) return [];
	return readRows(lines).map((row) => type.create({ kind: row.kind, depth: row.depth, checked: row.checked }, inlineMarkdown(row.text, schema)));
}

/** Plain lines as rows of one kind (pasted into a row of that kind): each line a row, depth from its indent. */
export function linesAsRows(lines: string[], schema: Schema, kind: string): PMNode[] {
	const type = schema.nodes.flat_list_item;
	const kept = lines.filter((l) => l.trim());
	const depths = depthsOf(kept.map(indentOf));
	return kept.map((line, i) => type.create({ kind, depth: depths[i], checked: false }, schema.text(line.trim())));
}
