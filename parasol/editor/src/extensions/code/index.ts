/**
 * Code blocks: plain text, no marks. ``` as you type, ⌘⌥C, the `/` menu. Tab and Shift+Tab indent
 * and outdent lines. Never spell-checked or autocorrected. A block keeps its
 * language (the Markdown fence's, ```ts) and, once someone sets them, its own Wrap and Line numbers;
 * otherwise those follow the app's defaults (defaults.ts). The bar, the highlighting and the line
 * numbers are the page UI's (ui/code-view.ts), so this loads without a DOM.
 */
import { setBlockKeeping } from '../../model/blocks';
import type { Extension } from '../../core/extension';
import { codeMarkdown } from './markdown';
import { toBlock } from '../list';
import { codeRule, exitCodeBlock, indentCode, newlineInCodeBlock, outdentCode, unsetCode } from './commands';
import { codeDefaultsPlugin } from './defaults';

export { exitCodeBlock, indentCode, newlineInCodeBlock, outdentCode } from './commands';
export { CODE_DEFAULTS, COLLAPSED_HEIGHT, codeBlockLook, codeDefaultsKey, codeDefaultsOf, codeDefaultsPlugin, setCodeDefaults, tabsToSpaces, type CodeBlockDefaults } from './defaults';
export { CODE_LANGUAGES, PLAIN_TEXT, codeLanguageLabel, findCodeLanguage, type CodeLanguage } from './languages';

/** Code is never spell-checked or autocorrected. */
export const NO_SPELLCHECK = { spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' } as const;

const flag = (value: string | null): boolean | null => (value === 'true' ? true : value === 'false' ? false : null);

export const code: Extension = {
	name: 'code',
	markdown: codeMarkdown,
	requires: ['paragraph'],
	nodes: {
		code_block: {
			content: 'text*',
			marks: '',
			group: 'block',
			code: true,
			defining: true,
			/** What an empty block says while the caret is in it (extensions/placeholder). */
			placeholder: 'Code',
			/**
			 * `language`: the fence's (```ts), as written, kept for Markdown; '' is plain text.
			 * `info`: the rest of the fence's line (```ts title="app.ts" {1,3}), kept and written back, or null.
			 * `wrap`, `lineNumbers`: this block's own, or null to follow the app's defaults (defaults.ts).
			 */
			attrs: { language: { default: '' }, wrap: { default: null }, lineNumbers: { default: null }, info: { default: null } },
			unsetAttrs: { info: null },
			parseDOM: [
				{
					tag: 'pre',
					preserveWhitespace: 'full',
					getAttrs: (dom) => {
						const el = dom as HTMLElement;
						// A <pre><code class="language-ts"> from another page keeps its language too.
						const fromClass = /(?:^|\s)(?:language|lang)-(\S+)/.exec(el.querySelector('code')?.className ?? '')?.[1];
						return { language: el.getAttribute('data-language') ?? fromClass ?? '', wrap: flag(el.getAttribute('data-wrap')), lineNumbers: flag(el.getAttribute('data-line-numbers')), info: el.getAttribute('data-info') || null };
					},
				},
			],
			toDOM: (node) => [
				'pre',
				{
					...NO_SPELLCHECK,
					...(node.attrs.language && { 'data-language': node.attrs.language }),
					...(typeof node.attrs.wrap === 'boolean' && { 'data-wrap': String(node.attrs.wrap) }),
					...(typeof node.attrs.lineNumbers === 'boolean' && { 'data-line-numbers': String(node.attrs.lineNumbers) }),
					...(node.attrs.info && { 'data-info': String(node.attrs.info) }),
				},
				['code', 0],
			],
		},
	},
	commands: ({ schema }) => ({
		'code.set': { run: setBlockKeeping(schema.nodes.code_block), label: 'Code block', keys: ['Mod-Alt-8', 'Mod-Alt-c'] },
		'code.exit': { run: exitCodeBlock, label: 'Leave code block', keys: ['Shift-Enter', 'Mod-Enter'] },
		'code.indent': { run: indentCode, label: 'Indent', keys: ['Tab'] },
		'code.outdent': { run: outdentCode, label: 'Outdent', keys: ['Shift-Tab'] },
	}),
	keys: () => ({
		'Mod-Alt-8': { run: 'code.set' },
		'Mod-Alt-c': { run: 'code.set' },
		// 10, the text-block band: mutually exclusive with headings' and quotes' Enter.
		Enter: { run: newlineInCodeBlock, priority: 10 },
		// 100, special blocks: Shift+Enter leaves code before it would be a line break (0); ⌘Enter before a selected picture's (also 100, listed after).
		'Shift-Enter': { run: 'code.exit', priority: 100 },
		'Mod-Enter': { run: 'code.exit', priority: 100 },
		Backspace: { run: unsetCode, priority: 10 },
		// 60: before a list row's, a nested block's and a quote's Tab (the 50 band), which would move the block.
		Tab: { run: 'code.indent', priority: 60 },
		'Shift-Tab': { run: 'code.outdent', priority: 60 },
	}),
	// 31: state only (the defaults), no props; before the code views' decorations (30), which read it in the same transaction.
	plugins: ({ options }) => [{ plugin: codeDefaultsPlugin(options.codeBlocks), priority: 31 }],
	inputRules: () => [codeRule()],
	slashItems: ({ schema }) => [{ id: 'code', group: 'Basic', icon: 'lucide:square-code', label: 'Code block', hint: '```', words: 'snippet pre', aliases: ['```', 'pre'], run: toBlock(setBlockKeeping(schema.nodes.code_block)) }],
};
