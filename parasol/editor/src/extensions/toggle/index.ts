/**
 * Toggles: a summary line with blocks under it that open and close, Notion's toggle
 * block. In HTML and Markdown it's `<details>` with its `<summary>`, as GitHub draws it.
 *
 *   schema.ts     the `toggle` node (a container whose head is its summary) and `toggle_summary`
 *   state.ts      which toggles are open: decorations, never the document
 *   commands.ts   making, leaving, opening; the keys in and around one
 *   view.ts       the chevron in the gutter
 *
 * Made from the `/` menu (Toggle), Turn into, ⌘⌥7, `> ` at a line's start (Notion's; `"` makes a
 * quote) or a paste of `<details>`. Toggles nest, and work in quotes,
 * columns and callouts.
 */
import type { Extension } from '../../core/extension';
import { toggleMarkdown } from '../../markdown/nodes/toggle';
import { both } from '../../core/keys';
import { enterFromSummary, exitToggleOnEnter, flipAllToggles, flipToggleAtCaret, joinOnDelete, joinSummaryOnBackspace, stepOverHidden, toggleRule, unwrapOnBackspace, wrapInToggle } from './commands';
import { toggleNodes, TOGGLE } from './schema';
import { togglePlugin } from './state';
import { summaryView, ToggleView } from './view';

export { addBlockInside, toggleBlockAt, enterFromSummary, exitToggleOnEnter, flipAllToggles, flipToggle, flipToggleAtCaret, joinOnDelete, joinSummaryOnBackspace, makeToggle, stepOverHidden, summaryAt, toggleRule, unwrapToggle, wrapInToggle } from './commands';
export { bodyStart, hiddenBy, isOpen, isToggle, revealAt, setToggles, toggleKey, togglesIn, type ToggleMeta } from './state';
export { SUMMARY, TOGGLE, summaryLevel } from './schema';
export type { ChevronDress } from './view';

// 50, the containers band (quotes, list rows).
const CONTAINER = 50;
const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
// Every key the base keymap joins blocks with (the Mac's Ctrl-H and Ctrl-D too) keeps out of a closed toggle.
const BACK = ['Mod-Backspace', 'Shift-Backspace', ...(mac ? ['Ctrl-h', 'Alt-Backspace', 'Ctrl-Alt-Backspace'] : [])];
const FORWARD = ['Delete', 'Mod-Delete', ...(mac ? ['Ctrl-d', 'Alt-Delete', 'Alt-d'] : [])];

export const toggle: Extension = {
	name: 'toggle',
	requires: ['paragraph', 'list'],
	markdown: toggleMarkdown,
	nodes: toggleNodes,
	commands: () => ({
		'toggle.turnInto': { run: wrapInToggle, label: 'Toggle', keys: ['Mod-Alt-7'] },
		// Opening and closing is no edit, so no undo step either.
		'toggle.flip': { run: flipToggleAtCaret, label: 'Open or close toggle', keys: ['Mod-Enter'], step: false },
		'toggle.all': { run: flipAllToggles, label: 'Open or close all toggles', keys: ['Mod-Alt-t'], step: false },
	}),
	keys: () => ({
		// Notion's ⌘⌥7; nothing else binds it.
		'Mod-Alt-7': { run: 'toggle.turnInto' },
		// In a summary or a toggle's blocks: after a selected page block (110), code (100), media (100) and a table (100), and after a to-do's check (50, listed first), so a to-do inside checks.
		'Mod-Enter': { run: 'toggle.flip', priority: CONTAINER },
		...both('Mod-Alt-t', { run: 'toggle.all' }),
		Enter: [
			{ run: enterFromSummary, priority: CONTAINER },
			// After nest's Enter (50, listed first), which takes a nested empty line out a level first.
			{ run: exitToggleOnEnter, priority: CONTAINER },
		],
		Backspace: [
			{ run: unwrapOnBackspace, priority: CONTAINER },
			// After list rows (50, listed first), which turn to text first; a nested block goes out a level first (nest's, by its depth).
			{ run: joinSummaryOnBackspace, priority: CONTAINER },
		],
		...Object.fromEntries(BACK.map((k) => [k, { run: joinSummaryOnBackspace, priority: CONTAINER }])),
		...Object.fromEntries(FORWARD.map((k) => [k, { run: joinOnDelete, priority: CONTAINER }])),
		// After a selected block's arrows (cursors, 100); before the page title's ↑ (0).
		ArrowUp: { run: stepOverHidden('up'), priority: CONTAINER },
		ArrowDown: { run: stepOverHidden('down'), priority: CONTAINER },
		ArrowLeft: { run: stepOverHidden('left'), priority: CONTAINER },
		ArrowRight: { run: stepOverHidden('right'), priority: CONTAINER },
	}),
	inputRules: () => [toggleRule()],
	// 35: decorations only (no props but drawing), beside the placeholder's (30).
	plugins: () => [{ plugin: togglePlugin(), priority: 35 }],
	nodeViews: ({ options }) => ({
		[TOGGLE]: (node, view, getPos, decorations) => new ToggleView(node, view, getPos, decorations, options.toggleChevron),
		toggle_summary: summaryView,
	}),
	slashItems: () => [{ id: 'toggle', group: 'Basic', icon: 'lucide:list-collapse', label: 'Toggle', hint: '>', words: 'collapse collapsible details disclosure expand fold accordion', aliases: ['>'], run: wrapInToggle }],
};
