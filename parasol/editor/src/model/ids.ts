/**
 * Block ids: every block node (group `block`, with an `id` attribute) carries a short
 * random id that is unique in its document, so links to blocks, comments, undo and sections can
 * find a block by id instead of by position.
 *
 * The rules, applied by `fixIds` after each change (extensions/block-ids) and on load (read.ts):
 *  - a block with no id gets one; if it took the place of a block whose id is gone from the
 *    document (Turn into, a block type change that made a fresh node), it takes that id back;
 *  - two blocks with the same id (Duplicate, a paste of copied blocks): the one at the old
 *    block's place keeps it, the others get new ones; a moved block keeps its id.
 *
 * Format: 10 characters of `[0-9a-z]` (about 51 bits), like Notion's ids but short enough to read
 * in a link. Ids are unique within a document; a link from outside names the page and the block.
 *
 * Pure: ProseMirror only.
 */
import { Fragment, type Node } from 'prosemirror-model';
import type { Mappable, Transform } from 'prosemirror-transform';
import { nodeAt, nodesIn } from './blocks';
import { setAttributes } from './together';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
export const BLOCK_ID_LENGTH = 10;
// What's kept as an id: ours, or another app's (a Notion uuid) as long as it's a plain token.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** True for a usable block id (ours are 10 of `[0-9a-z]`; another app's plain token is kept). */
export const isBlockId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

/** A new random id. */
export function newBlockId(random: () => number = defaultRandom): string {
	let out = '';
	for (let i = 0; i < BLOCK_ID_LENGTH; i++) out += ALPHABET[Math.floor(random() * ALPHABET.length) % ALPHABET.length];
	return out;
}

const defaultRandom = (): number => {
	const c = globalThis.crypto;
	if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
	return Math.random();
};

/**
 * A repeatable id maker for one seed (mulberry32 over an FNV hash of the seed): the same saved
 * document read twice gets the same ids, so reading is pure and a reload isn't a change.
 */
export function seededIds(seed: string): () => string {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
	let a = h >>> 0;
	const random = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
	return () => newBlockId(random);
}

/** `seededIds(seed())`, with the seed only worked out when the first id is asked for. */
export function lazyIds(seed: () => string): () => string {
	let make: (() => string) | undefined;
	return () => (make ??= seededIds(seed()))();
}

/** True if this node takes a block id. */
export const takesId = (node: Node): boolean => node.isBlock && node.type.spec.attrs?.id !== undefined && node.type !== node.type.schema.topNodeType;

/** Every block that takes an id, in document order, with its position. Doesn't look inside text blocks. */
export function idBlocks(doc: Node): { pos: number; node: Node; id: string | null }[] {
	const out: { pos: number; node: Node; id: string | null }[] = [];
	doc.descendants((node, pos) => {
		if (takesId(node)) out.push({ pos, node, id: isBlockId(node.attrs.id) ? node.attrs.id : null });
		return !node.isTextblock;
	});
	return out;
}

/** The blocks that take an id between `from` and `to` (whole blocks: from and to are between blocks), as `idBlocks` lists them. */
export function idBlocksIn(doc: Node, from: number, to: number): { pos: number; node: Node; id: string | null }[] {
	const out: { pos: number; node: Node; id: string | null }[] = [];
	nodesIn(doc, from, to, (node, pos) => {
		if (pos < from || pos + node.nodeSize > to) return !node.isTextblock;
		if (takesId(node)) out.push({ pos, node, id: isBlockId(node.attrs.id) ? node.attrs.id : null });
		return !node.isTextblock;
	});
	return out;
}

/** The id of the block at `pos`, or null. */
export function blockIdAt(doc: Node, pos: number): string | null {
	const node = nodeAt(doc, pos);
	return node && takesId(node) && isBlockId(node.attrs.id) ? node.attrs.id : null;
}

/** Where the block with this id starts, or null. */
export function findBlockById(doc: Node, id: string): { pos: number; node: Node } | null {
	let found: { pos: number; node: Node } | null = null;
	doc.descendants((node, pos) => {
		if (found) return false;
		if (takesId(node) && node.attrs.id === id) found = { pos, node };
		return !found && !node.isTextblock;
	});
	return found;
}

/** Where the block with each id starts (the first, for an id two blocks have). */
export function blockPlaces(doc: Node): Map<string, number> {
	const out = new Map<string, number>();
	for (const { id, pos } of idBlocks(doc)) if (id && !out.has(id)) out.set(id, pos);
	return out;
}

export type IdChange = {
	/** The document before the change, to give ids back and pick which duplicate keeps one. */
	before: Node;
	/** Maps positions in `before` to positions in the transform's document. */
	mapping: Mappable;
	/** Maps positions in the transform's document back to `before`. */
	back: Mappable;
};

/**
 * The ids the rules above give, as places and ids in document order, without setting them: every
 * block in `doc` ends up with a unique id. `change` says what the document was before, when there
 * was a before (an edit); without it (a load) the first of two equal ids keeps it.
 */
export function idFixes(doc: Node, makeId: () => string = newBlockId, change?: IdChange): { pos: number; id: string }[] {
	return fixesAndIds(doc, makeId, change).out;
}

/** Every id in `doc`, in document order; null when a block has none, or another block's (a page saved here has neither). */
function uniqueIds(doc: Node): Set<string> | null {
	const ids = new Set<string>();
	let right = true;
	doc.descendants((node) => {
		if (right && takesId(node)) right = isBlockId(node.attrs.id) && ids.size < ids.add(node.attrs.id).size;
		return right && !node.isTextblock;
	});
	return right ? ids : null;
}

/** `idFixes`, and every id the document has once they're given (`used`). */
function fixesAndIds(doc: Node, makeId: () => string, change?: IdChange): { out: { pos: number; id: string }[]; used: Set<string> } {
	const all = uniqueIds(doc);
	if (all) return { out: [], used: all };
	const out: { pos: number; id: string }[] = [];
	const blocks = idBlocks(doc);
	const count = new Map<string, number>();
	for (const b of blocks) if (b.id) count.set(b.id, (count.get(b.id) ?? 0) + 1);
	const used = new Set(count.keys());
	const fresh = () => {
		let id = makeId();
		while (used.has(id)) id = makeId();
		used.add(id);
		return id;
	};
	// Duplicates: which place keeps the id. With a before, the old block's place; else the first.
	const keeper = new Map<string, number>();
	const twice = blocks.filter((b) => b.id && count.get(b.id)! > 1);
	if (twice.length) {
		const before = new Map(change && blockPlaces(change.before));
		const places = new Set(twice.map((b) => `${b.pos} ${b.id}`));
		for (const { id, pos } of twice as { id: string; pos: number }[]) {
			if (keeper.has(id)) continue;
			const old = before.get(id);
			const at = old === undefined ? -1 : change!.mapping.map(old, 1);
			keeper.set(id, places.has(`${at} ${id}`) ? at : pos);
		}
	}
	for (const b of blocks) {
		if (b.id && (count.get(b.id) ?? 0) < 2) continue;
		if (b.id && keeper.get(b.id) === b.pos) continue;
		let id: string | null = null;
		if (!b.id && change) {
			// A block made fresh in place of another (its type changed): it takes that block's id back.
			const was = blockIdAt(change.before, change.back.map(b.pos, 1));
			if (was && !used.has(was)) used.add((id = was));
		}
		out.push({ pos: b.pos, id: id ?? fresh() });
	}
	return { out, used };
}

/** Gives every block in `tr.doc` a unique id (the rules above), as attribute steps on `tr`. */
export function fixIds(tr: Transform, makeId: () => string = newBlockId, change?: IdChange): void {
	setAttributes(tr, 'id', idFixes(tr.doc, makeId, change).map(({ pos, id }) => ({ pos, value: id })));
}

/**
 * The document with every block given a unique id, as `fixIds` would, built in one pass:
 * on load most blocks need one, and a step for each copies the page's list of blocks each time.
 */
export function withIds(doc: Node, makeId: () => string = newBlockId): Node {
	const { out: fixes, used } = fixesAndIds(doc, makeId);
	if (!fixes.length) return remember(doc, used);
	const ids = new Map(fixes.map((f) => [f.pos, f.id]));
	const rebuild = (node: Node, pos: number): Node => {
		// `pos` is where the node starts; its content starts one after (the document's at 0).
		let content = node.content;
		if (!node.isTextblock && !node.isLeaf) {
			const start = node === doc ? 0 : pos + 1;
			const kids: Node[] = [];
			let changed = false;
			node.forEach((child, offset) => {
				const next = rebuild(child, start + offset);
				changed ||= next !== child;
				kids.push(next);
			});
			if (changed) content = Fragment.fromArray(kids);
		}
		const id = node === doc ? undefined : ids.get(pos);
		if (id === undefined && content === node.content) return node;
		return node.type.create(id === undefined ? node.attrs : { ...node.attrs, id }, content, node.marks);
	};
	return remember(rebuild(doc, -1), used);
}

/**
 * The ids of documents `withIds` made, every block's and each once: the block-ids plugin
 * starts from them, so the first change to a page just opened looks only at the blocks it touched
 * instead of working out the whole page's ids again.
 */
const idsOf = new WeakMap<Node, Set<string>>();

function remember(doc: Node, ids: Set<string>): Node {
	idsOf.set(doc, ids);
	return doc;
}

/**
 * A document about to be shown, every block with its id: one made from Markdown or an app's own
 * JSON has none. A block given its id once it's being typed in is drawn again, which breaks off the
 * word an input method is composing there.
 */
export const readyDoc = (doc: Node): Node => (idsOf.has(doc) ? doc : withIds(doc, lazyIds(() => JSON.stringify(doc.toJSON()))));

/** Every block id in `doc`, when `withIds` made it (a copy, the caller's to change); else undefined. */
export function knownIds(doc: Node): Set<string> | undefined {
	const ids = idsOf.get(doc);
	return ids && new Set(ids);
}
