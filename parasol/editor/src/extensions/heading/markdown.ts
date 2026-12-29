/**
 * Headings in Markdown: `#`, `##`, `###`; `####` and deeper read as level 3,
 * and are written back as deep as they were (`written`) while the heading stays level 3. A line break in one is
 * `<br>`, since a heading is one line. An attribute block at its end, `## Title {#id}`, is kept on
 * the heading as written (`attributes`: markdown/attributes.ts) and written back after its text.
 */
import type { MarkdownRules } from '../../core/markdown';
import { attributesAt } from '../../markdown/attributes';

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/s;

/**
 * A heading's text and the attribute block at its end (with the spaces before it), if it has one.
 * A block right after a link, `## [text](href){rel="nofollow"}`, is the link's.
 */
function withBlock(text: string): { text: string; attributes: string | null } {
	const open = text.endsWith('}') ? text.lastIndexOf('{') : -1;
	// `\{` is a brace someone typed.
	if (open < 0 || text[open - 1] === '\\' || text[open - 1] === ')' || attributesAt(text, open)?.end !== text.length) return { text, attributes: null };
	const inner = text.slice(0, open).trimEnd();
	return { text: inner, attributes: text.slice(inner.length) };
}

export const headingMarkdown: MarkdownRules = {
	blocks: [
		{
			name: 'heading',
			// 70: after a rule's (80), before toggles, quotes and lists. The bands are in ARCHITECTURE.md.
			priority: 70,
			starts: (lines, at) => HEADING.test(lines[at]),
			parse(lines, at, md) {
				const m = HEADING.exec(lines[at])!;
				const { heading } = md.schema.nodes;
				const depth = m[1].length;
				const level = Math.min(3, depth);
				const deep = depth > 3 && 'written' in (heading.spec.attrs ?? {}) ? { written: depth } : {};
				const read = 'attributes' in (heading.spec.attrs ?? {}) ? withBlock(m[2] ?? '') : { text: m[2] ?? '', attributes: null };
				return { node: heading.create({ level, ...deep, ...(read.attributes && { attributes: read.attributes }) }, md.inline(read.text)), lines: 1 };
			},
		},
	],
	write: {
		heading(node, md) {
			const text = md.inline(node, '<br>').replace(/#$/, '\\#');
			const block = typeof node.attrs.attributes === 'string' ? node.attrs.attributes : '';
			// Text that ends like a block, on a heading with none, keeps its brace as text.
			const open = !block && withBlock(text).attributes ? text.lastIndexOf('{') : -1;
			const kept = open < 0 ? text : `${text.slice(0, open)}\\${text.slice(open)}`;
			// Its own block never sits right after a link's `)`: there it would read as the link's.
			const own = !text ? block.trimStart() : text.endsWith(')') && block.startsWith('{') ? ` ${block}` : block;
			const level = Number(node.attrs.level);
			const depth = level === 3 && [4, 5, 6].includes(node.attrs.written) ? node.attrs.written : level;
			return `${'#'.repeat(depth)} ${kept}${own}`.trimEnd();
		},
	},
};
