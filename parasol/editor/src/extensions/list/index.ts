/**
 * Flat lists: every list row is its own block (of the document, or of a quote) with a kind (bullet,
 * ordered, todo) and a depth, so indenting never restructures the document and rows drag and paste
 * like any block. Enter and Backspace are commands.ts, Tab depth.ts, Mod+Enter and the box todo.ts,
 * the box as a checkbox for screen readers todo-box.ts.
 * Its helpers (rows.ts, turn.ts) are exported for the features that keep rows' depths right.
 */
import type { Extension } from '../../core/extension';
import { listMarkdown } from './markdown';
import { convertTopLevelFlatListOnBackspace, inList, joinNestedFlatListOnBackspace, splitOrExitFlatListItem } from './commands';
import { indentFlatListItem, outdentFlatListItem } from './depth';
import { buildFlatListPlugin } from './plugin';
import { todoBoxPlugin } from './todo-box';
import { listRules } from './rules';
import { flatListItem } from './schema';
import { toggleTodo } from './todo';
import { toList } from './turn';

export * from './rows';
export * from './commands';
export { changeBlockDepth, changeDepthOf, changeFlatListDepth, indentFlatListItem, outdentFlatListItem } from './depth';
export { flatListShortcut } from './rules';
export { toggleTodo, toggleTodosAt } from './todo';
export { toBlock, toList } from './turn';
export { buildFlatListPlugin } from './plugin';
export { LIST_INDENT_REM } from './schema';

// 50, the containers band: after a selected picture (100) and Enter at a block's start (60), before headings, quotes and code (10).
const LIST = 50;

export const list: Extension = {
	name: 'list',
	markdown: listMarkdown,
	requires: ['paragraph'],
	nodes: { flat_list_item: flatListItem },
	commands: () => ({
		'list.indent': { run: indentFlatListItem, label: 'Indent', keys: ['Tab'] },
		'list.outdent': { run: outdentFlatListItem, label: 'Outdent', keys: ['Shift-Tab'] },
		'list.splitOrExit': { run: splitOrExitFlatListItem, label: 'New row', keys: ['Enter'] },
		// ⌘⌥4–6, Notion's block type keys; ⌘⇧7–9 Google Docs' (numbered, bulleted, checklist).
		// With footnotes on, ⌘⇧8 is
		// Insert footnote instead (footnote/index.ts binds it ahead of this).
		'list.todo': { run: toList('todo'), label: 'To-do list', keys: ['Mod-Alt-4', 'Mod-Shift-9'] },
		'list.bullet': { run: toList('bullet'), label: 'Bulleted list', keys: ['Mod-Alt-5', 'Mod-Shift-8'] },
		'list.numbered': { run: toList('ordered'), label: 'Numbered list', keys: ['Mod-Alt-6', 'Mod-Shift-7'] },
		'list.toggleTodo': { run: toggleTodo, label: 'Check to-do', keys: ['Mod-Enter'] },
	}),
	keys: () => ({
		'Mod-Alt-4': { run: 'list.todo' },
		'Mod-Alt-5': { run: 'list.bullet' },
		'Mod-Alt-6': { run: 'list.numbered' },
		'Mod-Shift-7': { run: 'list.numbered' },
		'Mod-Shift-8': { run: 'list.bullet' },
		'Mod-Shift-9': { run: 'list.todo' },
		Enter: { run: 'list.splitOrExit', priority: LIST },
		// After code's and a selected picture's (100); only taken on a to-do, so a paragraph's Mod+Enter is left alone.
		'Mod-Enter': { run: 'list.toggleTodo', priority: LIST },
		Backspace: [
			{ run: convertTopLevelFlatListOnBackspace, priority: LIST },
			{ run: joinNestedFlatListOnBackspace, priority: LIST },
		],
		// Tab and Shift+Tab indent and outdent in a list (and are swallowed there). Anywhere else Tab moves focus on, as in any field.
		Tab: [
			{ run: 'list.indent', priority: LIST },
			{ run: inList, priority: LIST },
		],
		'Shift-Tab': [
			{ run: 'list.outdent', priority: LIST },
			{ run: inList, priority: LIST },
		],
	}),
	inputRules: () => listRules(),
	// 50: the numbers and the to-do click, after the keymap (100), before the + line (40).
	plugins: () => [
		{ plugin: buildFlatListPlugin(), priority: 50 },
		// The to-dos' checkboxes for screen readers: decorations only.
		{ plugin: todoBoxPlugin(), priority: 50 },
	],
	slashItems: () => [
		{ id: 'bullet', group: 'Basic', icon: 'lucide:list', label: 'Bulleted list', hint: '-', words: 'unordered points bullets dash', aliases: ['ul', '-', '*'], run: toList('bullet') },
		{ id: 'ordered', group: 'Basic', icon: 'lucide:list-ordered', label: 'Numbered list', hint: '1.', words: 'ordered steps numbers', aliases: ['ol', '1.'], run: toList('ordered') },
		{ id: 'todo', group: 'Basic', icon: 'lucide:list-todo', label: 'To-do list', hint: '[]', words: 'todo task checkbox check checklist', aliases: ['[]', 'task'], run: toList('todo') },
	],
};
