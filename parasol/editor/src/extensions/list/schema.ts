/**
 * The list row node. kind is bullet, ordered, or todo. depth is how far it is nested under the
 * previous list item. start is the number a numbered list begins at, on its first row, when it isn't
 * 1; a row further down the list goes on from the one above whatever it says. Children are the following items with a greater depth, not nodes inside this one.
 */
import type { NodeSpec } from 'prosemirror-model';

/** How far each depth indents a row, in rem (a drag's depth by x steps by it too). */
export const LIST_INDENT_REM = 1.5;

/** A list's first number from text, or null when it's 1, the usual, or no number. */
export function readStart(raw: string | null | undefined): number | null {
	const n = raw && /^\d{1,9}$/.test(raw.trim()) ? Number(raw) : 1;
	return n === 1 ? null : n;
}

export const flatListItem: NodeSpec = {
	content: 'inline*',
	group: 'block',
	defining: true,
	// Its own toDOM draws its depth (the nest extension draws every other block's).
	drawsDepth: true,
	attrs: {
		kind: { default: 'bullet' },
		depth: { default: 0 },
		checked: { default: false },
		start: { default: null },
	},
	unsetAttrs: { start: null },
	parseDOM: [
		{
			tag: 'div[data-flat-list-item]',
			getAttrs(dom) {
				const el = dom as HTMLElement;
				return {
					kind: el.getAttribute('data-kind') || 'bullet',
					depth: Number(el.getAttribute('data-depth') || '0'),
					checked: el.getAttribute('data-checked') === 'true',
					start: readStart(el.getAttribute('data-start')),
				};
			},
		},
		// A list copied from a web page: each <li> is a row, as deep as the lists around it.
		{
			tag: 'li',
			getAttrs(dom) {
				const el = dom as HTMLElement;
				let depth = -1;
				for (let up = el.parentElement; up; up = up.parentElement) if (up.matches('ul, ol')) depth++;
				const box = el.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]') as HTMLInputElement | null;
				return {
					kind: box || el.hasAttribute('data-checked') ? 'todo' : el.parentElement?.matches('ol') ? 'ordered' : 'bullet',
					depth: Math.max(0, depth),
					checked: box ? box.hasAttribute('checked') || box.checked : el.getAttribute('data-checked') === 'true',
					start: el.parentElement?.matches('ol') && !el.previousElementSibling ? readStart(el.parentElement.getAttribute('start')) : null,
				};
			},
		},
	],
	toDOM(node) {
		const depth = Number(node.attrs.depth ?? 0);
		return [
			'div',
			{
				'data-flat-list-item': 'true',
				'data-kind': String(node.attrs.kind ?? 'bullet'),
				'data-depth': String(depth),
				'data-checked': node.attrs.checked ? 'true' : 'false',
				...(typeof node.attrs.start === 'number' && { 'data-start': String(node.attrs.start) }),
				class: 'flat-list-item',
				...(depth > 0 ? { style: `margin-left: ${depth * LIST_INDENT_REM}rem` } : {}),
			},
			0,
		];
	},
};
