/**
 * Toggles in Markdown, the toggle extension's `markdown`:
 * HTML's details, as GitHub draws it: `<details>`, then `<summary>text</summary>` (its inline
 * Markdown kept), a blank line, the toggle's blocks, a blank line and `</details>`. Whether it's
 * open isn't written: `<details open>` reads as any other. A `<details>` inside one nests; a code
 * fence's lines are left alone.
 *
 * A toggle heading (a summary with a `heading` level) writes its title in that heading's tag,
 * `<summary><h2>Title</h2></summary>`, which GitHub draws as a heading that folds, and reads back
 * the same; any reader that doesn't know it keeps the title as the summary's text.
 *
 * Nodes: `toggle` (`toggle_summary block*`) and `toggle_summary` (inline text, `heading` 0–3).
 */
import type { MarkdownRules } from '../../core/markdown';

/** `<details>` alone on a line (or with its summary after it): a toggle starts. */
export const DETAILS_OPEN = /^ {0,3}<details(?:\s+open(?:=(?:""|''|"open"|'open'))?)?\s*>[ \t]*(?:<summary>(.*)<\/summary>[ \t]*)?$/is;
/** `</details>` alone on a line: a toggle ends. */
export const DETAILS_CLOSE = /^ {0,3}<\/details>[ \t]*$/i;
/** A toggle's `<summary>…</summary>` line. */
const SUMMARY = /^[ \t]*<summary>(.*)<\/summary>[ \t]*$/is;
/** A `<details>` this extension doesn't read as a toggle (one with attributes) nests too. */
const NESTED = /^ {0,3}<details(?=[\s>])(?!.*<\/details>\s*$)/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
/** A summary that is one heading: `<h2>Title</h2>`. */
const HEADING = /^<h([1-3])>(.*)<\/h\1>$/is;

/**
 * The toggle whose `<details>` is line `i`: its summary's Markdown, its blocks' lines and the line
 * after its `</details>`.
 */
export function readDetails(lines: readonly string[], i: number): { summary: string; body: string[]; next: number } | null {
	const open = DETAILS_OPEN.exec(lines[i]);
	if (!open) return null;
	let summary = open[1];
	let j = i + 1;
	if (summary === undefined) {
		while (j < lines.length && !lines[j].trim()) j++;
		const line = SUMMARY.exec(lines[j] ?? '');
		if (line) (summary = line[1]), j++;
		else j = i + 1;
	}
	const body: string[] = [];
	let depth = 1;
	let fence = '';
	for (; j < lines.length; j++) {
		const line = lines[j];
		if (fence) {
			const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
			if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = '';
		} else if (FENCE_OPEN.test(line)) fence = FENCE_OPEN.exec(line)![1];
		else if (NESTED.test(line)) depth++;
		else if (DETAILS_CLOSE.test(line) && --depth === 0) return { summary: summary ?? '', body, next: j + 1 };
		body.push(line);
	}
	return { summary: summary ?? '', body, next: j };
}

export const toggleMarkdown: MarkdownRules = {
	blocks: [
		{
			name: 'toggle',
			// 60: after headings (70), before callouts and quotes.
			priority: 60,
			starts: (lines, at) => DETAILS_OPEN.test(lines[at]),
			parse(lines, at, md) {
				const details = readDetails(lines, at)!;
				const { toggle, toggle_summary } = md.schema.nodes;
				// A title of one space is a title.
				const text = details.summary.trim() || (details.summary && ' ');
				const heading = HEADING.exec(text);
				const level = heading && toggle_summary.spec.attrs?.heading ? Number(heading[1]) : 0;
				const summary = toggle_summary.create(level ? { heading: level } : null, md.inline(level ? heading![2].trim() : text));
				return { node: toggle.create(null, [summary, ...md.blocks(details.body)]), lines: details.next - at };
			},
		},
		{
			// A stray `</details>` ends the paragraph above it, and is text.
			name: 'toggle-end',
			priority: 60,
			starts: (lines, at) => DETAILS_CLOSE.test(lines[at]),
			parse: () => null,
		},
	],
	write: {
		toggle(node, md) {
			// A toggle cut from the middle (a copy) may have lost its summary.
			const first = node.firstChild;
			const hasSummary = first?.type.name === 'toggle_summary';
			const text = hasSummary ? md.inline(first!, '<br>') : '';
			const level = hasSummary ? Math.min(3, Math.max(0, Number(first!.attrs.heading) || 0)) : 0;
			const summary = level ? `<h${level}>${text}</h${level}>` : text;
			const inner = md.blocks(hasSummary ? node.copy(node.content.cut(first!.nodeSize)) : node);
			return `<details>\n<summary>${summary}</summary>\n${inner ? `\n${inner}\n\n` : ''}</details>`;
		},
	},
};
