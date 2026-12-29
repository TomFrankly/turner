/**
 * Code blocks in Markdown: a ``` fence (longer when the code holds one), with the block's language
 * after it (```ts). Reading takes ~~~ fences too; the info string's first word is the language, and
 * the rest (`title="app.ts" {1,3}`) is kept as written (`info`).
 *
 * The language is kept as written; tidying it is the code extension's languages' job.
 */
import type { MarkdownRules } from '../../core/markdown';

/** An opening fence and what's after it (a backtick after ``` makes the line text, a code span). */
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/;

export const codeMarkdown: MarkdownRules = {
	blocks: [
		{
			name: 'code',
			// 100: a fence's lines are code, whatever they look like.
			priority: 100,
			starts: (lines, at) => FENCE.test(lines[at]),
			parse(lines, at, md) {
				const fence = FENCE.exec(lines[at])!;
				const mark = fence[1];
				const code: string[] = [];
				let i = at + 1;
				for (; i < lines.length; i++) {
					const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
					if (close && close[1][0] === mark[0] && close[1].length >= mark.length) break;
					code.push(lines[i]);
				}
				const body = code.join('\n');
				const type = md.schema.nodes.code_block;
				const [, language, info] = /^(\S*)\s*(.*)$/.exec(fence[2].trim())!;
				const own = type.spec.attrs ?? {};
				const attrs = { ...('language' in own && { language }), ...('info' in own && info && { info }) };
				return { node: type.create(attrs, body ? md.schema.text(body) : null), lines: i + 1 - at };
			},
		},
	],
	write: {
		code_block(node) {
			const text = node.textContent;
			const extra = String(node.attrs.info ?? '').replace(/\s+/g, ' ').trim();
			// A language of two words can't go after a fence: its first is written. What follows the
			// language needs one before it (`text` for plain text), or it would be read as the language.
			const language = String(node.attrs.language ?? '').trim().split(/\s+/)[0] || (extra ? 'text' : '');
			const info = extra ? `${language} ${extra}` : language;
			// A backtick after a ``` fence would make the line text: that block's fence is ~~~.
			const mark = info.includes('`') ? '~' : '`';
			// A fence of its own inside the code is indented up to three spaces: this one is longer.
			const longest = Math.max(2, ...(text.match(mark === '~' ? /^ {0,3}~{3,}/gm : /^ {0,3}`{3,}/gm) ?? []).map((r) => r.trim().length));
			const fence = mark.repeat(longest + 1);
			return `${fence}${info}\n${text}${text ? '\n' : ''}${fence}`;
		},
	},
};
