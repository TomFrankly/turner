/**
 * Decorations kept by block: a plugin whose decorations follow from the blocks themselves (a
 * nested block's indent, a block's color, a numbered row's label, a to-do's box, code's colors)
 * keeps one entry for each of the page's blocks, and builds again only the entries of the blocks a
 * change touched (model/changes.ts).
 *
 *   init: (_, state) => decorateAll(state.doc, build),
 *   apply: (tr, set) => redecorate(set, tr, build),
 *   props: { decorations(state) { return forView(this.getState(state)) } }
 *
 * `build(doc, span)` gives the decorations for the blocks in a span (every block whose node lies
 * inside it, quotes' lines too); `widen` may grow the span first, for decorations that depend on
 * the blocks around (a numbered row's label counts the rows above it).
 *
 * An entry's places are counted from its own block, so a change to one block moves nothing in the
 * others: ProseMirror's DecorationSet holds places in the page, and maps every one of them on
 * every key. `BlockDecorations` is a DecorationSet all the same (the view, `find`, `eq`): its
 * places in the page are worked out when something asks. The page's own update (page-update.ts)
 * compares entries instead, and draws only the blocks whose entry changed.
 *
 * Relies on what a DecorationSet and a Decoration are inside (`local`, `children`, `forChild`,
 * `copy`), which prosemirror-view keeps to itself; decorations.test.ts compares both kinds of set.
 */
import type { Node } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { blockPos, childIndexAt, startsOf } from '../model/blocks';
import { changedSpan, spanFrom, type Span } from '../model/changes';

export type BuildDecorations = (doc: Node, span: Span) => Decoration[];
export type WidenSpan = (doc: Node, span: Span) => Span;

/** A Decoration's own parts that aren't in its typings. */
type Inside = Decoration & { copy(from: number, to: number): Decoration; inline: boolean; widget: boolean; type: { eq(other: unknown): boolean } };
const moved = (d: Decoration, by: number) => (by ? (d as Inside).copy(d.from + by, d.to + by) : d);
export const isInline = (d: Decoration): boolean => (d as Inside).inline;
export const isWidget = (d: Decoration): boolean => (d as Inside).widget;
const sameType = (a: Decoration, b: Decoration) => (a as Inside).type.eq((b as Inside).type);

/** `[from, to, set, from, to, set, …]`, sorted: the sets inside a node's children, by where each child starts. */
type Kids = (number | DecorationSet)[];
type SetInside = { local: Decoration[]; children: Kids; localsInner(node: Node): Decoration[]; eq(other: unknown): boolean; forChild(offset: number, node: Node): DecorationSet };
const insideOf = (set: DecorationSet) => set as unknown as SetInside;
const makeSet = (local: Decoration[], children: Kids): DecorationSet => new (DecorationSet as unknown as new (local: Decoration[], children: Kids) => DecorationSet)(local, children);

/** One of the page's blocks: the decorations on the block itself (what they are; where is where the block is), and the set inside it, placed from its content's start. */
export type BlockEntry = { own: readonly Decoration[]; inside: DecorationSet };
/** A block with no decorations. */
export const NO_ENTRY: BlockEntry = { own: [], inside: DecorationSet.empty };

export class BlockDecorations extends DecorationSet {
	private drawn: { local: Decoration[]; children: Kids } | null = null;
	/** The block the view asks for next, when it asks for each in turn. */
	private at = 0;

	/** `filled` counts the blocks with decorations. */
	constructor(
		readonly doc: Node,
		readonly entries: readonly BlockEntry[],
		readonly filled: number,
	) {
		super(...([[], []] as unknown as []));
	}

	/** DecorationSet's own two fields, which its methods read: the decorations on the page's blocks and the sets inside them, placed in the page. */
	private placed(): { local: Decoration[]; children: Kids } {
		if (this.drawn) return this.drawn;
		const local: Decoration[] = [];
		const children: Kids = [];
		if (this.filled) {
			const starts = startsOf(this.doc);
			this.entries.forEach((e, i) => {
				if (e === NO_ENTRY) return;
				for (const d of e.own) local.push((d as Inside).copy(starts[i], starts[i + 1]));
				if (e.inside !== DecorationSet.empty) children.push(starts[i], starts[i + 1], e.inside);
			});
		}
		return (this.drawn = { local, children });
	}
	get local(): Decoration[] {
		return this.placed().local;
	}
	get children(): Kids {
		return this.placed().children;
	}
	// DecorationSet's constructor writes its own (empty) two.
	set local(_: unknown) {}
	set children(_: unknown) {}

	/** What the view asks for each block it draws: the set inside the block at `offset`. */
	forChild(offset: number, node: Node): DecorationSet {
		if (node.isLeaf || !this.filled) return DecorationSet.empty;
		const starts = startsOf(this.doc);
		let i = this.at;
		if (starts[i] !== offset) i = childIndexAt(this.doc, offset);
		if (i >= this.entries.length || starts[i] !== offset) return DecorationSet.empty;
		this.at = i + 1;
		return forView(this.entries[i].inside);
	}

	eq(other: unknown): boolean {
		if (other === this) return true;
		if (other instanceof BlockDecorations) {
			if (other.entries === this.entries && other.doc === this.doc) return true;
			if (!this.filled || !other.filled) return this.filled === other.filled;
			// The same page: block by block. Another one may have the same decorations in the same places on other blocks.
			if (other.doc === this.doc) return this.entries.every((e, i) => sameEntry(e, other.entries[i]));
		}
		return insideOf(DecorationSet.prototype).eq.call(this, other);
	}

	/** This set with one more decoration, on or inside one of the page's blocks (the caret's hint). */
	with(deco: Decoration): BlockDecorations {
		const i = childIndexAt(this.doc, deco.from);
		const [more] = entriesOf(this.doc, spanFrom(this.doc, i, i), [deco]);
		const was = this.entries[i];
		const own = more.own.length ? [...was.own, ...more.own] : was.own;
		const inside = more.inside === DecorationSet.empty ? was.inside : was.inside.add(this.doc.child(i), more.inside.find());
		return this.replaced(this.doc, i, 1, [{ own, inside }]);
	}

	/** The set for `doc`: `made`, from block `first` on, in place of the `was` entries there. The blocks around keep theirs. */
	replaced(doc: Node, first: number, was: number, made: readonly BlockEntry[]): BlockDecorations {
		// The same decorations as before (a letter typed changes none on most blocks): the same list, so nothing is copied or compared.
		if (made.length === was && made.every((e, k) => sameEntry(this.entries[first + k], e))) return new BlockDecorations(doc, this.entries, this.filled);
		let filled = this.filled;
		for (let i = first; i < first + was; i++) if (this.entries[i] !== NO_ENTRY) filled--;
		for (const e of made) if (e !== NO_ENTRY) filled++;
		return new BlockDecorations(doc, this.entries.slice(0, first).concat(made, this.entries.slice(first + was)), filled);
	}
}

/** True when two blocks have the same decorations, in the same places inside them. */
export const sameEntry = (a: BlockEntry, b: BlockEntry): boolean =>
	a === b || (a.own.length === b.own.length && a.own.every((d, i) => sameType(d, b.own[i])) && insideOf(a.inside).eq(b.inside));

/** Decorations (placed from `parent`'s content) shared out: the ones wholly inside a child to that child, from its own content's start, the rest kept. */
function share(parent: Node, decos: readonly Decoration[]): { local: Decoration[]; inside: Map<number, Decoration[]> } {
	const local: Decoration[] = [];
	const inside = new Map<number, Decoration[]>();
	for (const d of decos) {
		const i = childIndexAt(parent, d.from);
		const child = parent.maybeChild(i);
		const start = blockPos(parent, i);
		if (!child || child.isLeaf || d.from <= start || d.to >= start + child.nodeSize) {
			local.push(d);
			continue;
		}
		const list = inside.get(i);
		const at = moved(d, -start - 1);
		if (list) list.push(at);
		else inside.set(i, [at]);
	}
	return { local, inside };
}

const byPlace = (a: Decoration, b: Decoration) => a.from - b.from || a.to - b.to;
/** A node decoration is right only over exactly one child. */
const fits = (parent: Node, d: Decoration): boolean => {
	if (isWidget(d)) return true;
	if (isInline(d)) return d.from < d.to;
	const i = childIndexAt(parent, d.from);
	const child = parent.maybeChild(i);
	return !!child && !child.isText && blockPos(parent, i) === d.from && d.from + child.nodeSize === d.to;
};

/**
 * `DecorationSet.create(parent, decos)`, which looks through every decoration for each child: on
 * a block that holds thousands, they're shared out to its children first.
 */
export function setIn(parent: Node, decos: Decoration[]): DecorationSet {
	if (parent.inlineContent || parent.childCount * decos.length < 4096) return DecorationSet.create(parent, decos);
	const { local, inside } = share(parent, decos);
	const children: Kids = [];
	for (const i of [...inside.keys()].sort((a, b) => a - b)) {
		const start = blockPos(parent, i);
		const set = setIn(parent.child(i), inside.get(i)!);
		if (set !== DecorationSet.empty) children.push(start, start + parent.child(i).nodeSize, set);
	}
	const own = local.sort(byPlace).filter((d) => fits(parent, d));
	return own.length || children.length ? makeSet(own, children) : DecorationSet.empty;
}

/** The entries of the page's blocks in `span`, from decorations placed in the page. One that is on none of those blocks and inside none has no entry to go in, and is left out. */
function entriesOf(doc: Node, span: Span, decos: readonly Decoration[]): BlockEntry[] {
	const out = new Array<BlockEntry>(span.last - span.first + 1).fill(NO_ENTRY);
	const { local, inside } = share(doc, decos);
	for (const [i, list] of inside) {
		const set = setIn(doc.child(i), list);
		if (out[i - span.first] && set !== DecorationSet.empty) out[i - span.first] = { own: NO_ENTRY.own, inside: set };
	}
	for (const d of local) {
		if (isWidget(d) || isInline(d) || !fits(doc, d)) continue;
		const i = childIndexAt(doc, d.from) - span.first;
		if (out[i]) out[i] = { own: [...out[i].own, d], inside: out[i].inside };
	}
	return out;
}

/** The whole page as one span. */
export const wholeDoc = (doc: Node): Span => ({ first: 0, last: doc.childCount - 1, from: 0, to: doc.content.size });

/** A set built for the whole page (a plugin's `init`). */
export function decorateAll(doc: Node, build: BuildDecorations): BlockDecorations {
	const span = wholeDoc(doc);
	const entries = entriesOf(doc, span, build(doc, span));
	return new BlockDecorations(doc, entries, entries.reduce((n, e) => n + (e === NO_ENTRY ? 0 : 1), 0));
}

/** The set after `tr`: built again for the blocks `tr` touched, the other blocks' entries as they were. */
export function redecorate(set: BlockDecorations, tr: Transaction, build: BuildDecorations, widen?: WidenSpan): BlockDecorations {
	if (!tr.docChanged) return set;
	const doc = tr.doc;
	let span = set.doc === tr.before ? changedSpan([tr]) : null;
	if (span && widen) span = widen(doc, span);
	// The blocks past the span are the ones the page ended with before.
	const was = span ? set.entries.length - (doc.childCount - 1 - span.last) - span.first : -1;
	if (!span || was < 0) return decorateAll(doc, build);
	return set.replaced(doc, span.first, was, entriesOf(doc, span, build(doc, span)));
}

/** The set after a change that gives nothing new decorations or other ones: the touched blocks' own move with their text. `build` makes the whole set again when it can't be told what moved. */
export function movedWith(set: BlockDecorations, tr: Transaction, build: BuildDecorations): BlockDecorations {
	if (!tr.docChanged) return set;
	const doc = tr.doc;
	const span = set.doc === tr.before ? changedSpan([tr]) : null;
	const was = span ? set.entries.length - (doc.childCount - 1 - span.last) - span.first : -1;
	if (!span || was < 0) return decorateAll(doc, build);
	const starts = startsOf(set.doc);
	const local: Decoration[] = [];
	const children: Kids = [];
	for (let i = span.first; i < span.first + was; i++) {
		const e = set.entries[i];
		for (const d of e.own) local.push((d as Inside).copy(starts[i], starts[i + 1]));
		if (e.inside !== DecorationSet.empty) children.push(starts[i], starts[i + 1], e.inside);
	}
	const moved = local.length || children.length ? makeSet(local, children).map(tr.mapping, doc).find() : [];
	return set.replaced(doc, span.first, was, entriesOf(doc, span, moved));
}

/** The set with the page's blocks from `from` to `to` built again: their decorations follow from more than the blocks (where the caret is). */
export function rebuilt(set: BlockDecorations, from: number, to: number, build: BuildDecorations): BlockDecorations {
	const { doc } = set;
	if (!doc.childCount || from >= doc.content.size) return set;
	const span = spanFrom(doc, childIndexAt(doc, from), childIndexAt(doc, Math.max(from, to - 1)));
	return set.replaced(doc, span.first, span.last - span.first + 1, entriesOf(doc, span, build(doc, span)));
}

const quick = new WeakMap<DecorationSet, DecorationSet>();

/**
 * The set as a plugin's `decorations` prop gives it to the view. On every update the view
 * asks the page's set for each block's own decorations (`forChild`), and a DecorationSet answers
 * by reading every decoration at the page's level each time: thousands of blocks times thousands
 * of decorations on a long page. A set of node decorations and widgets only (no inline ones, which
 * a block would have to cut its share of) answers here from its list of blocks with decorations
 * inside them, by binary search: the same answer, in a few steps. A set kept by block does so itself.
 */
export function forView(set: DecorationSet): DecorationSet;
export function forView(set: DecorationSet | undefined): DecorationSet | undefined;
export function forView(set: DecorationSet | undefined): DecorationSet | undefined {
	if (!set || set === DecorationSet.empty) return set;
	if (set instanceof BlockDecorations) return set;
	let out = quick.get(set);
	if (out) return out;
	const { local, children } = insideOf(set);
	const plain = Array.isArray(local) && Array.isArray(children) && !local.some(isInline);
	// A few are as quick to read through.
	if (!plain || local.length + children.length < 16) {
		quick.set(set, set);
		return set;
	}
	out = Object.create(set) as DecorationSet;
	insideOf(out).forChild = (offset, node) => {
		if (node.isLeaf) return DecorationSet.empty;
		let lo = 0;
		let hi = children.length / 3;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if ((children[mid * 3] as number) < offset) lo = mid + 1;
			else hi = mid;
		}
		return lo * 3 < children.length && children[lo * 3] === offset ? forView(children[lo * 3 + 2] as DecorationSet) : DecorationSet.empty;
	};
	quick.set(set, out);
	return out;
}
