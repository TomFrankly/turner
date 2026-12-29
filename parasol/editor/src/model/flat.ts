/**
 * Nesting as pure data: each block of a container is a row `{ list, depth, kind, fixed }`, and
 * these work out ordinals, a row's children, depth changes and clamping, arrays in and arrays
 * out. Any block can nest: its children are the
 * deeper rows right after it, whatever their type, as in Notion. A `fixed` row is a block with
 * no depth (a schema without the nest extension, an unsupported block): always at 0, it never
 * moves a level. The list and nest extensions map nodes to rows and back.
 *
 * The logic was lifted out of the list's transactions in the restructure and widened from
 * list rows to every block.
 */

export type FlatListKind = 'bullet' | 'ordered' | 'todo';
/** A block as the nesting logic sees it: a list row (`list`, with a kind) or any other block, at a depth. */
export type FlatRow = {
	list: boolean;
	depth: number;
	kind?: FlatListKind;
	/** The number a numbered list that begins at this row starts from (1 when not given). */
	start?: number;
	fixed?: boolean;
	/** Takes no children (a plain heading): Tab never puts the row after it a level under it. */
	childless?: boolean;
};

/** A numbered row's label: 1, a, i, then round again as it nests deeper. */
export function formatOrdinal(n: number, depth: number): string {
	const cycle = ((depth % 3) + 3) % 3;
	if (cycle === 1) return toAlpha(n);
	if (cycle === 2) return toRoman(n);
	return String(n);
}

/**
 * How many digits' room a label takes: 1–2 stay in the gutter, 3 or more need a wider row. Letters
 * run narrower than digits (viii. is as wide as 88.), so four of them take three digits' room, and
 * each one more a digit more.
 */
export function markerDigits(ordinal: string): number {
	const wide = /^\d/.test(ordinal) || ordinal.length < 4 ? ordinal.length : ordinal.length - 1;
	return Math.min(6, Math.max(1, wide));
}

function toAlpha(n: number): string {
	let value = Math.max(1, n);
	let label = '';
	while (value > 0) {
		value -= 1;
		label = String.fromCharCode(97 + (value % 26)) + label;
		value = Math.floor(value / 26);
	}
	return label;
}

const NUMERALS: Array<[number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
function toRoman(n: number): string {
	let value = Math.max(1, n);
	let label = '';
	for (const [amount, glyph] of NUMERALS) {
		while (value >= amount) {
			label += glyph;
			value -= amount;
		}
	}
	return label;
}

/**
 * Numbered rows at the same depth share a count until a different sibling interrupts them.
 * Deeper blocks do not interrupt; a block at the same depth or shallower does (a paragraph
 * nested under a numbered row leaves the count going). (flatListOrdinals)
 */
export function listOrdinals(rows: readonly FlatRow[]): { index: number; ordinal: string; digits: number }[] {
	const out: { index: number; ordinal: string; digits: number }[] = [];
	const counts: (number | undefined)[] = [];
	rows.forEach((row, index) => {
		const depth = row.depth;
		if (!row.list) {
			// A container's head sits at -1 (extensions/list/rows.ts): it ends every count.
			counts.length = Math.min(counts.length, Math.max(0, depth));
			return;
		}
		counts.length = Math.min(counts.length, depth + 1);
		if (row.kind !== 'ordered') {
			counts[depth] = undefined;
			return;
		}
		const count = counts[depth] === undefined ? (row.start ?? 1) : counts[depth]! + 1;
		counts[depth] = count;
		const ordinal = formatOrdinal(count, depth);
		out.push({ index, ordinal, digits: markerDigits(ordinal) });
	});
	return out;
}

/** The index just past row `index` and the rows nested under it (blockMove's groupEnd). */
export function groupEnd(rows: readonly FlatRow[], index: number): number {
	const depth = rows[index].depth;
	let j = index + 1;
	while (j < rows.length && rows[j].depth > depth) j++;
	return j;
}

/** The rows nested under row `index`: the deeper rows right after it. */
export function listChildren(rows: readonly FlatRow[], index: number): number[] {
	const out: number[] = [];
	const end = groupEnd(rows, index);
	for (let i = index + 1; i < end; i++) out.push(i);
	return out;
}

/** Each run of rows that nest (between fixed ones) rebased to start at depth 0; a row one deeper stays one deeper. (rebaseFlatListDepths) */
export function rebaseDepths(rows: readonly FlatRow[]): number[] {
	const out = rows.map((r) => r.depth);
	let start = 0;
	while (start < rows.length) {
		if (rows[start].fixed) {
			start++;
			continue;
		}
		let end = start;
		let min = Infinity;
		while (end < rows.length && !rows[end].fixed) min = Math.min(min, rows[end++].depth);
		const base = Number.isFinite(min) ? min : 0;
		for (let i = start; i < end; i++) out[i] = Math.max(0, rows[i].depth - base);
		start = end;
	}
	return out;
}

/** When row `index` loses its depth (it becomes a block that can't nest), its children move up by its depth plus one. (collectChildrenToOutdent) */
export function childrenToOutdent(rows: readonly FlatRow[], index: number): { index: number; depth: number }[] {
	if (!rows[index]) return [];
	const parent = rows[index].depth;
	return listChildren(rows, index).map((i) => ({ index: i, depth: Math.max(0, rows[i].depth - (parent + 1)) }));
}

/** How far under the row above a row may go: one level, none under a row that takes no children. */
const under = (row: FlatRow | undefined) => (row?.childless ? 0 : 1);

/** The deepest a row at `index` may sit, given the depths above it: one under the row above, 0 first. */
const maxDepth = (depths: readonly number[], index: number) => (index > 0 ? depths[index - 1] + 1 : 0);

/**
 * Every changed row and the first row after them sit between 0 and one under the row above. A row
 * that moves goes no deeper than a childless row above it; one that stays where it was may stay
 * under it (a heading's children from before the rule, or made by Backspace in a toggle heading).
 */
function fits(rows: readonly FlatRow[], next: readonly number[], from: number, to: number): boolean {
	for (let i = from; i <= Math.min(to, rows.length - 1); i++) {
		if (rows[i].fixed) continue;
		const moved = next[i] !== rows[i].depth;
		if (next[i] < 0 || next[i] > maxDepth(next, i) - (moved && i > 0 ? 1 - under(rows[i - 1]) : 0)) return false;
	}
	return true;
}

/**
 * Tab or Shift+Tab on row `index`: its new depth (at most one under the row above, level with a
 * childless one), and its
 * children's, moved by as much. Null when nothing changes or the row can't nest. (changeFlatListDepth)
 */
export function depthChange(rows: readonly FlatRow[], index: number, action: 'indent' | 'outdent'): { depth: number; children: { index: number; depth: number }[] } | null {
	if (rows[index].fixed) return null;
	const current = rows[index].depth;
	if (action === 'indent' && index === 0) return null;
	const prevDepth = index > 0 ? rows[index - 1].depth : 0;
	// Under a row that takes no children (a plain heading), no deeper than it.
	const next = action === 'indent' ? Math.max(current, prevDepth, Math.min(prevDepth + under(rows[index - 1]), current + 1)) : Math.max(0, current - 1);
	if (next === current) return null;
	const delta = next - current;
	return { depth: next, children: listChildren(rows, index).map((i) => ({ index: i, depth: Math.max(0, rows[i].depth + delta) })) };
}

/**
 * Tab or Shift+Tab over rows `first`…`last` (a text selection across them): every row there and
 * every row nested under one moves a level, each once, or nothing moves if any row would end up
 * below 0 or more than one level under the row above it.
 * Returns the rows that move and their new depths, or null.
 */
export function rangeDepthChange(rows: readonly FlatRow[], first: number, last: number, action: 'indent' | 'outdent'): { index: number; depth: number }[] | null {
	const delta = action === 'indent' ? 1 : -1;
	let end = last + 1;
	for (let i = first; i <= last; i++) end = Math.max(end, groupEnd(rows, i));
	const next = rows.map((r) => r.depth);
	const moved: number[] = [];
	for (let i = first; i < end; i++) {
		if (rows[i].fixed) continue;
		next[i] += delta;
		moved.push(i);
	}
	if (!moved.length || !fits(rows, next, first, end)) return null;
	return moved.map((index) => ({ index, depth: next[index] }));
}

/**
 * Tab and Shift+Tab on a block selection: each selected row moves a level with the rows nested
 * under it, and a selected row already inside another selected row's group moves once, with it.
 * Fixed blocks stay. All of them move or none (a row would sit more than one level under the
 * row above, or above 0). Returns each moved row's new depth.
 */
export function setDepthChange(rows: readonly FlatRow[], indices: Iterable<number>, action: 'indent' | 'outdent'): { index: number; depth: number }[] | null {
	const delta = action === 'indent' ? 1 : -1;
	const next = rows.map((r) => r.depth);
	const moved = new Set<number>();
	for (const i of [...new Set(indices)].sort((a, b) => a - b)) {
		if (i < 0 || i >= rows.length || rows[i].fixed || moved.has(i)) continue;
		const end = groupEnd(rows, i);
		for (let j = i; j < end; j++) {
			if (moved.has(j) || rows[j].fixed) continue;
			next[j] += delta;
			moved.add(j);
		}
	}
	if (!moved.size) return null;
	const order = [...moved].sort((a, b) => a - b);
	if (!fits(rows, next, order[0], order[order.length - 1] + 1)) return null;
	return order.map((index) => ({ index, depth: next[index] }));
}

/**
 * Rows dropped under `previous` (the block above, or null at the top): each row pulled up so it
 * sits at most one level under the row above, the rows nested under it moved by as much.
 * Returns each row's new depth. (settleDroppedListDepths)
 */
export function settleDepths(rows: readonly FlatRow[], previous: FlatRow | null): number[] {
	const out = rows.map((r) => (r.fixed ? 0 : r.depth));
	let prev: number | null = previous ? previous.depth : null;
	let i = 0;
	while (i < rows.length) {
		const origin = out[i];
		const max = prev === null ? 0 : prev + 1;
		const delta = origin > max ? max - origin : 0;
		out[i] = Math.max(0, origin + delta);
		prev = out[i];
		i++;
		while (i < rows.length && !rows[i].fixed && rows[i].depth > origin) {
			out[i] = Math.max(0, rows[i].depth + delta);
			prev = out[i];
			i++;
		}
	}
	return out;
}

/**
 * After whole rows are removed, a row whose parent went moves out a level for each one gone.
 * Returns the new depth of each surviving row that changes. (outdentSurvivingListChildren)
 */
export function survivorDepths(rows: readonly (FlatRow & { removed: boolean })[]): Map<number, number> {
	/** The row each is nested right under: the last one above it that's shallower, when that's by one level. */
	const parents: (number | null)[] = [];
	const above: number[] = [];
	rows.forEach(({ depth }, index) => {
		while (above.length && rows[above[above.length - 1]].depth >= depth) above.pop();
		const last = above[above.length - 1];
		parents.push(depth > 0 && last !== undefined && rows[last].depth === depth - 1 ? last : null);
		above.push(index);
	});
	const parentOf = (index: number): number | null => parents[index];
	const out = new Map<number, number>();
	rows.forEach((row, index) => {
		if (row.removed || row.depth === 0) return;
		let gone = 0;
		for (let p = parentOf(index); p !== null; p = parentOf(p)) if (rows[p].removed) gone++;
		if (gone) out.set(index, Math.max(0, row.depth - gone));
	});
	return out;
}
