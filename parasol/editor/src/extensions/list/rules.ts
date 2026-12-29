/**
 * List shortcuts as you type: `- `, `* `, `+ ` → bullet; `1. `, `1) ` → numbered (from the number typed); `[] `, `[ ] ` →
 * to-do; `[x] ` → checked to-do. They fire in the document and in a quote; on a row they change its
 * kind and keep its depth, and a nested paragraph or heading becomes a row at its depth. `1 ` without a dot stays text, as in Notion.
 */
import { InputRule } from 'prosemirror-inputrules';
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { FlatListKind } from '../../model/flat';
import { keptBlockAttrs } from '../../model/blocks';
import { depthOf } from '../../model/depth';
import { ruleRefused } from '../../core/input-rules';
import { flatKind, isFlatListItem } from './rows';
import { readStart } from './schema';

/** Turn the current text block into a flat list item, or retarget one that already is. */
export function flatListShortcut(state: EditorState, start: number, end: number, kind: FlatListKind, checked = false, begin: number | null = null): Transaction | null {
	const $start = state.doc.resolve(start);
	for (let depth = $start.depth; depth > 0; depth--) {
		if ($start.node(depth).type.name === 'list_item') return null;
	}
	const parent = $start.parent;
	if (isFlatListItem(parent)) {
		const tr = state.tr.delete(start, end);
		const pos = tr.mapping.map($start.before());
		const node = tr.doc.nodeAt(pos);
		if (node && (flatKind(node) !== kind || checked)) tr.setNodeMarkup(pos, undefined, { ...node.attrs, kind, checked, start: begin });
		return tr;
	}
	// A block of the document's or of a quote's.
	if ($start.depth < 1 || ($start.depth > 1 && $start.node(-1).type.name !== 'blockquote')) return null;
	if (parent.type.name !== 'paragraph' && parent.type.name !== 'heading') return null;
	const content = parent.content.cut(end - $start.start());
	// The row takes the block's place: its colour and depth stay.
	const node = state.schema.nodes.flat_list_item.create({ ...keptBlockAttrs(parent), kind, depth: depthOf(parent), checked, start: begin }, content);
	const tr = state.tr.replaceWith($start.before(), $start.after(), node);
	try {
		tr.setSelection(TextSelection.create(tr.doc, $start.before() + 1));
	} catch {
		/* the replacement still stands */
	}
	return tr;
}

const listRule = (pattern: RegExp, kind: FlatListKind, checked = false) =>
	new InputRule(pattern, (state, match, start, end) => (ruleRefused(state, start, end) ? null : flatListShortcut(state, start, end, kind, checked, kind === 'ordered' ? readStart(match[1]) : null)));

export const listRules = (): InputRule[] => [
	listRule(/^\s*([-*+])\s$/, 'bullet'),
	listRule(/^\s*(\d+)[.)]\s$/, 'ordered'),
	listRule(/^\s*\[\s?\]\s$/, 'todo'),
	listRule(/^\s*\[[xX]\]\s$/, 'todo', true),
];
