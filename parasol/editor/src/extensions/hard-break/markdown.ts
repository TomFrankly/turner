/**
 * A line break in Markdown: `<br>` in a line. The reader turns `\` (or two spaces) at a line's end
 * into one (markdown/read.ts), and the writer writes one as the block allows: `\` and a new line, or
 * `<br>` in a heading or a table cell.
 */
import type { MarkdownRules } from '../../core/markdown';

const BR = /^<br\s*\/?>/i;

export const hardBreakMarkdown: MarkdownRules = {
	inline: [
		{
			name: 'hard-break',
			start: '<',
			parse(text, at, md) {
				const m = BR.exec(text.slice(at));
				return m ? { nodes: [md.schema.nodes.hard_break.create()], length: m[0].length } : null;
			},
		},
	],
};
