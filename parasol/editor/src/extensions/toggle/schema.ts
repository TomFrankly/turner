/**
 * The toggle's nodes: `toggle` holds its summary line and then the blocks it opens to, and
 * `toggle_summary` is that line, which has no group, so it can only be a toggle's first child.
 * A toggle is a container (model/blocks.ts) whose summary is its head: its blocks move, nest and
 * select as a quote's do, and a caret in the summary is in the toggle block itself. Both read and
 * write HTML's `<details>` and `<summary>`, so copy and paste between apps keep them.
 *
 * A summary's `heading` (0, or a level 1–3) makes it a toggle heading, as Notion's: its text
 * drawn and read as that heading (`<summary><h2>…</h2></summary>`). 0 is a plain toggle and isn't
 * saved (`unsetAttrs`), so a page without toggle headings reads, draws and saves as before; only the toggleHeadings extension
 * makes one (extensions/toggle-heading), but every editor keeps one it's given.
 *
 * The toggle is a container.
 */
import type { NodeSpec } from 'prosemirror-model';

export const TOGGLE = 'toggle';
export const SUMMARY = 'toggle_summary';

/** The heading level of a `<summary>` from the h1–h3 it holds alone, else 0. */
function headingIn(el: HTMLElement): HTMLElement | null {
	const only = el.children.length === 1 && !(el.textContent ?? '').replace(el.children[0].textContent ?? '', '').trim();
	return only && /^H[1-3]$/.test(el.children[0].tagName) ? (el.children[0] as HTMLElement) : null;
}
/** A summary's `heading` as a level from 0 (none) to 3. */
export const summaryLevel = (level: unknown): number => Math.min(3, Math.max(0, Math.round(Number(level) || 0)));

export const toggleNodes: Record<string, NodeSpec> = {
	[TOGGLE]: {
		content: `${SUMMARY} block*`,
		group: 'block',
		// Its blocks are blocks as the page's are (model/blocks.ts); the summary is its head, not one of them.
		container: true,
		defining: true,
		parseDOM: [{ tag: 'details' }, { tag: 'div.pm-toggle' }],
		toDOM: () => ['details', { class: 'pm-toggle' }, 0],
	},
	[SUMMARY]: {
		content: 'inline*',
		defining: true,
		// Markdown shortcuts stand back in a toggle's title.
		inputRules: false,
		placeholder: 'Toggle',
		attrs: { heading: { default: 0 } },
		// Not saved while 0 (model/read.ts `docJSON`): a plain toggle's JSON is as it was.
		unsetAttrs: { heading: 0 },
		parseDOM: [
			{
				tag: 'summary',
				getAttrs: (el) => ({ heading: summaryLevel(headingIn(el)?.tagName[1] ?? el.dataset.heading) }),
				contentElement: (el) => headingIn(el as HTMLElement) ?? (el as HTMLElement),
			},
			{ tag: 'div.pm-toggle-summary', getAttrs: (el) => ({ heading: summaryLevel(el.dataset.heading) }) },
		],
		toDOM: (node) => {
			const level = summaryLevel(node.attrs.heading);
			return level ? ['summary', { class: 'pm-toggle-summary', 'data-heading': String(level) }, [`h${level}`, 0]] : ['summary', { class: 'pm-toggle-summary' }, 0];
		},
	},
};
