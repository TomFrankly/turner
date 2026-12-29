/**
 * Mentions in Markdown: `[@Name](mention:<id>)`, so a reader of the text sees the name and the
 * page reads the mention back. The name written is the thing's name now (or the one it was made
 * with, if it's gone).
 */
import type { MarkdownRules } from '../../core/markdown';
import { mentionInfo } from './core';

const MENTION = /^\[@((?:\\.|[^\]\\])+)\]\(mention:([^)\s]+)\)/;

export const mentionMarkdown: MarkdownRules = {
	inline: [
		{
			name: 'mention',
			start: '[',
			// 10: before a link's (0), so the same text isn't read as one.
			priority: 10,
			parse(s, i, md) {
				const m = MENTION.exec(s.slice(i));
				return m ? { nodes: [md.schema.nodes.mention.create({ id: m[2], label: md.unescape(m[1]) }, null, md.marks)], length: m[0].length } : null;
			},
		},
	],
	write: {
		mention(node) {
			const label = mentionInfo(String(node.attrs.id), String(node.attrs.label)).label;
			return `[@${label.replace(/([\\[\]])/g, '\\$1')}](mention:${String(node.attrs.id)})`;
		},
	},
};
