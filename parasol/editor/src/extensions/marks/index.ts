/**
 * Bold, italic, underline, strikethrough and code: the marks, their keys (⌘B ⌘I ⌘U ⌘⇧S ⌘E),
 * typed shortcuts, the format bar's buttons, and a stored code mark dropped once the caret leaves
 * code (stored-code.ts).
 */
import { toggleMark } from 'prosemirror-commands';
import type { Command, EditorState } from 'prosemirror-state';
import type { BarItem, Extension, KeyBinding } from '../../core/extension';
import { addMark, removeMark } from '../../model/together';
import { marksMarkdown } from './markdown';
import { both } from '../../core/keys';
import { markRules } from './rules';
import { storedCodePlugin } from './stored-code';
import { stickyMarksPlugin } from './sticky';

export type MarkName = 'strong' | 'em' | 'underline' | 'strikethrough' | 'code';

/**
 * Toggles a mark on the selection (the keys and the format bar's buttons). On text that only
 * partly has it, it adds it to all of it; it comes off only when all of it has it, as in Notion
 * and Google Docs.
 */
export const toggle =
	(name: MarkName): Command =>
	(state, dispatch) =>
		toggleMark(state.schema.marks[name], null, { removeWhenPresent: false })(forLongSelections(state), dispatch);

/** The state for a ProseMirror command that adds or takes off marks: its change does so in one step, however long the selection. */
const forLongSelections = (state: EditorState): EditorState =>
	Object.create(state, {
		tr: {
			get() {
				const { tr } = state;
				tr.addMark = (from, to, mark) => addMark(tr, from, to, mark);
				tr.removeMark = (from, to, mark) => removeMark(tr, from, to, mark);
				return tr;
			},
		},
	});

const BAR: Array<{ name: MarkName; label: string; icon: string; key: string }> = [
	{ name: 'strong', label: 'Bold', icon: 'lucide:bold', key: 'Mod-b' },
	{ name: 'em', label: 'Italic', icon: 'lucide:italic', key: 'Mod-i' },
	{ name: 'underline', label: 'Underline', icon: 'lucide:underline', key: 'Mod-u' },
	{ name: 'strikethrough', label: 'Strikethrough', icon: 'lucide:strikethrough', key: 'Mod-Shift-s' },
	{ name: 'code', label: 'Code', icon: 'lucide:code', key: 'Mod-e' },
];

/** Second keys: ⌘` for code, ⌘⇧X for strikethrough (Notion's other key, Slack's). */
const MORE_KEYS: Partial<Record<MarkName, string[]>> = { code: ['Mod-`'], strikethrough: ['Mod-Shift-x'] };

export const marks: Extension = {
	name: 'marks',
	markdown: marksMarkdown,
	marks: {
		strong: {
			// inclusive: false means typing at the end of bold text won't extend the bold
			// This enables proper markdown auto-formatting behavior (e.g., **bold** followed by normal text)
			inclusive: false,
			parseDOM: [
				{ tag: 'strong' },
				{ tag: 'b', getAttrs: (dom) => (dom as HTMLElement).style.fontWeight !== 'normal' && null },
				// 500 is Medium, which many pages set all their text in.
				{ style: 'font-weight', getAttrs: (value: string | HTMLElement): false | null => /^(bold(er)?|[6-9]\d{2,})$/.test(value as string) && null },
			],
			toDOM: () => ['strong', 0],
		},
		em: {
			inclusive: false,
			parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
			toDOM: () => ['em', 0],
		},
		underline: {
			inclusive: false,
			parseDOM: [{ tag: 'u' }, { style: 'text-decoration=underline' }],
			toDOM: () => ['u', 0],
		},
		strikethrough: {
			inclusive: false,
			parseDOM: [{ tag: 's' }, { tag: 'strike' }, { tag: 'del' }, { style: 'text-decoration=line-through' }],
			toDOM: () => ['s', 0],
		},
		code: {
			inclusive: false,
			parseDOM: [{ tag: 'code' }],
			// Never spell-checked or autocorrected, as code blocks aren't.
			toDOM: () => ['code', { spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }, 0],
		},
	},
	commands: () => Object.fromEntries(BAR.map((b) => [`marks.${b.name}`, { run: toggle(b.name), label: b.label, keys: [b.key, ...(MORE_KEYS[b.name] ?? [])] }])),
	keys: () => {
		const keys: Record<string, KeyBinding> = {};
		for (const b of BAR) for (const key of [b.key, ...(MORE_KEYS[b.name] ?? [])]) Object.assign(keys, both(key, { run: `marks.${b.name}` }));
		return keys;
	},
	inputRules: () => markRules(),
	// 22: an appendTransaction that drops a stored code mark the caret has left (stored-code.ts), then
	// the format mode that keeps a format turned on at a bare caret for what's typed next (sticky.ts).
	plugins: () => [
		{ plugin: storedCodePlugin(), priority: 22 },
		{ plugin: stickyMarksPlugin(), priority: 22 },
	],
	barItems: (): BarItem[] => BAR.map((b) => ({ id: `mark-${b.name}`, label: b.label, mark: b.name, icon: b.icon, keys: [b.key] })),
};
