/**
 * The paragraph: the block text is typed in. Enter at a block's start puts a paragraph above it;
 * Enter anywhere else splits the block (the fallback, after every other block's Enter).
 */
import { setBlockKeeping } from '../../model/blocks';
import type { Extension } from '../../core/extension';
import { paragraphMarkdown } from './markdown';
import { toBlock } from '../list';
import { insertParagraphAboveAtBlockStart, splitKeepingDepth } from './commands';

export { insertBlock, insertParagraphAboveAtBlockStart, splitKeepingDepth } from './commands';
export { isBlankLine, lineAtEnd, pressBelowLastBlock } from './click-below';
export { lineBetween } from './click-between';

export const paragraph: Extension = {
	name: 'paragraph',
	markdown: paragraphMarkdown,
	/**
	 * `gap`: the blank lines before a block in Markdown read with `lineBreaks: 'paragraph'`
	 * (markdown/read.ts), so `writeMarkdown` with it writes them back; null for one made in the
	 * editor. Not saved while unset, and kept when a block is turned into another.
	 */
	blockAttrs: { gap: { default: null } },
	nodes: {
		paragraph: {
			content: 'inline*',
			group: 'block',
			parseDOM: [{ tag: 'p' }],
			toDOM: () => ['p', 0],
		},
	},
	commands: ({ schema }) => ({
		'paragraph.set': { run: setBlockKeeping(schema.nodes.paragraph), label: 'Text', keys: ['Mod-Alt-0'] },
	}),
	keys: () => ({
		'Mod-Alt-0': { run: 'paragraph.set' },
		Enter: [
			// 60: after a selected picture (100), before list rows (50): Enter at a row's start puts a paragraph above it too.
			{ run: insertParagraphAboveAtBlockStart, priority: 60 },
			// -100, the fallback: every block's own Enter goes first. A new line keeps a nested block's depth.
			{ run: splitKeepingDepth, priority: -100 },
		],
	}),
	slashItems: ({ schema }) => [{ id: 'text', group: 'Basic', icon: 'lucide:pilcrow', label: 'Text', hint: '', words: 'paragraph plain', aliases: ['p'], run: toBlock(setBlockKeeping(schema.nodes.paragraph)) }],
};
