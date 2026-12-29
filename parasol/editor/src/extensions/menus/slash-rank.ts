/**
 * The `/` menu's filter: which rows a query matches, best first, and which rows fit the
 * caret's line. The score, as tiers:
 *
 *   6  an alias or the id typed whole (`/h1`, `/ul`, `/---`)
 *   5  the name starts with the query (`/h` → the headings)
 *   4  an alias starts with it
 *   3  a later word of the name starts with it (`/list` → Bulleted list)
 *   2  the name holds it
 *   1  one of the row's search words starts with it (`/photo` → Image; `/to` no longer finds it)
 *   0.5  its letters in order in the name, the first at a word's start (`/hd2` → Heading 2, `/td` → To-do list)
 *
 * Equal tiers keep the menu's order (its sections), so the menu never reshuffles rows that match
 * alike.
 */
import type { EditorState } from 'prosemirror-state';
import type { SlashItem } from '../../core/extension';

/** The characters a `/query` may hold: letters, digits, spaces and the Markdown marks aliases use (`#`, `-`, `*`, `.`, `[]`, `>`, `` ` ``). */
export const SLASH_QUERY = /^[a-z0-9 #\-*.[\]>`]*$/i;

const words = (s: string) => s.split(/[^a-z0-9]+/).filter(Boolean);

/** `query`'s characters in order in `text`, the first at the start of a word. */
function inOrder(text: string, query: string): boolean {
	const q = query.replace(/\s+/g, '');
	if (!q) return false;
	for (let start = 0; start < text.length; start++) {
		if (text[start] !== q[0] || (start > 0 && /[a-z0-9]/.test(text[start - 1]))) continue;
		let i = 1;
		for (let at = start + 1; at < text.length && i < q.length; at++) if (text[at] === q[i]) i++;
		if (i === q.length) return true;
	}
	return false;
}

/** How well `query` (lower case, trimmed) matches the row; 0 is no match. */
export function slashRank(item: Pick<SlashItem, 'id' | 'label' | 'words' | 'aliases'>, query: string): number {
	const q = query.trim().toLowerCase();
	if (!q) return 1;
	const label = item.label.toLowerCase();
	const aliases = [item.id, ...(item.aliases ?? [])].map((a) => a.toLowerCase());
	if (aliases.includes(q)) return 6;
	if (label.startsWith(q)) return 5;
	if (aliases.some((a) => a.startsWith(q))) return 4;
	if (words(label).slice(1).some((w) => w.startsWith(q))) return 3;
	if (label.includes(q)) return 2;
	if (item.words.toLowerCase().split(/\s+/).some((w) => w && w.startsWith(q))) return 1;
	if (inOrder(label, q)) return 0.5;
	return 0;
}

/** The rows `query` matches, best first; equal matches in the menu's order. */
export function rankSlash<T extends Pick<SlashItem, 'id' | 'label' | 'words' | 'aliases'>>(items: T[], query: string): T[] {
	if (!query.trim()) return items;
	return items
		.map((item, i) => ({ item, i, rank: slashRank(item, query) }))
		.filter((r) => r.rank > 0)
		.sort((a, b) => b.rank - a.rank || a.i - b.i)
		.map((r) => r.item);
}

/**
 * Whether the row fits the caret's line, the `/query` from `from` to `to` in it: a row that needs
 * an empty line (`emptyLine`) only where the line holds nothing else, and a row with `fits` only
 * where that says it can go.
 */
export function fitsLine(state: EditorState, item: SlashItem, range: { from: number; to: number } | null): boolean {
	if (item.emptyLine && range) {
		const { parent } = state.doc.resolve(range.from);
		if (parent.textContent.length > range.to - range.from) return false;
	}
	return !item.fits || item.fits(state);
}
