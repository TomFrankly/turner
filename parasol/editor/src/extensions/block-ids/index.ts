/**
 * Block ids: an `id` attribute on every block node, and a plugin that keeps them
 * unique after every change (model/ids.ts has the rules: new blocks get one, a block that changed
 * type keeps its own, a copy gets a new one, a moved block keeps its own). Ids aren't written to
 * the DOM, so a paste makes new ones; a cut and paste is a move only within one transaction (a
 * drag).
 *
 */
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import type { Extension } from '../../core/extension';
import { keepRuleState } from '../../core/appended';
import { changedSpan } from '../../model/changes';
import { setAttributes } from '../../model/together';
import { blockIdAt, blockPlaces, fixIds, idBlocksIn, knownIds, newBlockId, type IdChange } from '../../model/ids';

/**
 * The ids of a document whose ids are all there and all different, so a change only has to
 * look at the blocks it touched: `ids` is every id in `doc`.
 */
type Known = { doc: Node; ids: Set<string> };

/**
 * fixIds for a change to a document with known ids: the blocks the change touched are compared
 * with the ones they replaced. A block with no id, or with one another block has too (a block split
 * in two, a copy), gets one by the same rules (and the same calls to `makeId`, in the same order).
 * Gives up (false) when a block the change left alone is the one to get a new id: fixIds runs instead.
 */
function fixTouched(tr: Transaction, trs: readonly Transaction[], known: Known, makeId: () => string, change: IdChange): boolean {
	const span = changedSpan(trs);
	if (!span) return true;
	const grew = tr.doc.content.size - known.doc.content.size;
	const old = new Map(idBlocksIn(known.doc, span.from, span.to - grew).map((b) => [b.id, b.pos]));
	const now = idBlocksIn(tr.doc, span.from, span.to);
	/** Every id but the changed blocks'. */
	const used = known.ids;
	for (const id of old.keys()) if (id) used.delete(id);
	const first = new Map<string, number>();
	const twice = new Set<string>();
	for (const { id, pos } of now) {
		if (!id) continue;
		if (first.has(id) || used.has(id)) twice.add(id);
		if (!first.has(id)) first.set(id, pos);
	}
	/** The place that keeps an id two blocks have: the old block's, else the first. */
	const keeper = new Map<string, number>();
	if (twice.size) {
		const places = new Set(now.map((b) => `${b.pos} ${b.id}`));
		let left: Map<string, number> | undefined;
		for (const id of twice) {
			const other = used.has(id) ? (left ??= blockPlaces(known.doc)).get(id)! : null;
			const was = other ?? old.get(id);
			const at = was === undefined ? -1 : change.mapping.map(was, 1);
			let keeps = places.has(`${at} ${id}`) ? at : first.get(id)!;
			if (other !== null) {
				const there = other < span.from ? other : other + grew;
				if (at !== there && !(there < keeps && keeps !== at)) return false;
				keeps = there;
			}
			keeper.set(id, keeps);
		}
	}
	for (const id of first.keys()) used.add(id);
	const fresh = () => {
		let id = makeId();
		while (used.has(id)) id = makeId();
		used.add(id);
		return id;
	};
	const given: { pos: number; value: string }[] = [];
	for (const { id: has, pos } of now) {
		if (has && (!twice.has(has) || keeper.get(has) === pos)) continue;
		let id: string | null = null;
		const was = has ? null : blockIdAt(change.before, change.back.map(pos, 1));
		if (was && !used.has(was)) used.add((id = was));
		given.push({ pos, value: id ?? fresh() });
	}
	setAttributes(tr, 'id', given);
	return true;
}

export { blockIdAt, findBlockById, idBlocks, isBlockId, newBlockId } from '../../model/ids';

export const blockIdsKey = new PluginKey('block-ids');

export const blockIdsPlugin = (makeId: () => string = newBlockId) => {
	// The last document this plugin left with every id there and different, and its ids.
	let known: Known | null = null;
	return new Plugin({
		key: blockIdsKey,
		appendTransaction(trs, before, state) {
			if (!trs.some((t) => t.docChanged)) return null;
			const mapping = new Mapping(trs.flatMap((t) => t.mapping.maps));
			const tr = state.tr;
			const change = { before: before.doc, mapping, back: mapping.invert() };
			// A page just read (or read again) comes with its ids: its first change looks only at what it touched.
			if (known?.doc !== before.doc) {
				const ids = knownIds(before.doc);
				if (ids) known = { doc: before.doc, ids };
			}
			if (!(known && known.doc === before.doc && fixTouched(tr, trs, known, makeId, change))) {
				fixIds(tr, makeId, change);
				known = { doc: tr.doc, ids: new Set(blockPlaces(tr.doc).keys()) };
			}
			// Not in the middle of a word an input method is composing: the block would be drawn again
			// under it. The next change gives the ids.
			if (tr.docChanged && trs.some((t) => t.getMeta('composition') !== undefined)) return (known = null);
			known.doc = tr.doc;
			return tr.docChanged ? keepRuleState(trs, tr, state) : null;
		},
	});
};

export const blockIds: Extension = {
	name: 'block-ids',
	blockAttrs: { id: { default: null } },
	// -950: after the normalizer (-900), so blocks it adds get ids in the same pass; before section (-1000).
	plugins: () => [{ plugin: blockIdsPlugin(), priority: -950 }],
};
