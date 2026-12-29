/**
 * Draws a change on a long page by looking at the blocks it touched, not at every block.
 *
 * On each change ProseMirror's view goes through all of the page's blocks twice (to match what is
 * drawn with the new document, then to put the elements in order) and asks every plugin for the
 * decorations of each one: a letter typed costs as much as the page is long. Almost all of that
 * finds a block that is the same node, with the same decorations, already in its place. Here those
 * are found by comparing the two documents' lists of blocks and the plugins' lists of block entries
 * (decorations.ts), and ProseMirror's own update (`updateChildren`) runs on the runs of blocks that
 * are left: the ones a change made, took out or gave other decorations, the ones the browser
 * edited (`dirty`), and the ones beside a widget between two blocks.
 *
 * It's the same code of ProseMirror's that draws, on a stand-in for the page that holds a run of
 * its blocks (`Run`), so what a block becomes, which element it keeps and what a node view is told
 * are ProseMirror's answers. Anything unusual (the page's own elements changed under it, an inline
 * decoration across blocks, other plugins, a page of few blocks) is left to its whole update.
 *
 * Relies on the inside of prosemirror-view 1.x. When a part it needs isn't there, the page is drawn
 * the usual way. page-update.test.ts compares the two after random edits.
 */
import type { Node } from 'prosemirror-model';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { childIndexAt, startsOf } from '../model/blocks';
import { BlockDecorations, isInline, isWidget, NO_ENTRY, sameEntry, type BlockEntry } from './decorations';

/** ProseMirror's description of something drawn: the page, a block, a widget (no `node`). */
type Desc = {
	parent: Desc | undefined;
	node?: Node;
	dom: globalThis.Node;
	contentDOM: HTMLElement | null;
	children: Desc[];
	dirty: number;
	innerDeco: unknown;
	readonly size: number;
	update(node: Node, outerDeco: unknown, innerDeco: unknown, view: EditorView): boolean;
	updateChildren(view: EditorView, pos: number): void;
	updateOuterDeco(outerDeco: unknown): void;
};
type Inside = EditorView & { docView: Desc | null; trackWrites: globalThis.Node | null };
/** What the view asks for a block's decorations: one plugin's set, or a group of them. */
type Source = DecorationSet & { local: Decoration[]; children: (number | DecorationSet)[]; members?: DecorationSet[]; forChild(offset: number, node: Node): DecorationSet };

const CHILD_DIRTY = 1;

/** Pages with fewer blocks are drawn as ProseMirror does. How many changes were drawn each way, for tests. */
export const pageUpdate = { from: 100, short: 0, whole: 0 };

/** The sets behind what the view was given, or null for something else. */
function setsOf(source: unknown): Source[] | null {
	const members = (source as Source | null)?.members;
	if (Array.isArray(members)) return members.every((m) => m instanceof DecorationSet) ? (members as Source[]) : null;
	if (!(source instanceof DecorationSet)) return null;
	return (source as unknown) === DecorationSet.empty ? [] : [source as Source];
}

type Sparse = { doc: Node; entries: Map<number, BlockEntry>; widgets: number[] };
const sparse = new WeakMap<DecorationSet, Sparse | null>();
/**
 * A set that isn't kept by block (a selection's, a toggle's, an app's plugin), as the entries of the
 * blocks it decorates and where it has a widget between two. Null with an inline decoration on the
 * page itself, which each block gets a piece of.
 */
function sparseOf(set: Source, doc: Node): Sparse | null {
	const known = sparse.get(set);
	if (known !== undefined && (known === null || known.doc === doc)) return known;
	const entries = new Map<number, BlockEntry>();
	const widgets: number[] = [];
	const at = (i: number) => entries.get(i) ?? NO_ENTRY;
	let out: Sparse | null = { doc, entries, widgets };
	for (const d of set.local) {
		if (isInline(d)) {
			out = null;
			break;
		}
		if (isWidget(d)) widgets.push(d.from);
		else {
			const i = childIndexAt(doc, d.from);
			entries.set(i, { own: [...at(i).own, d], inside: at(i).inside });
		}
	}
	const starts = startsOf(doc);
	if (out) for (let k = 0; k < set.children.length; k += 3) {
		const from = set.children[k] as number;
		const i = childIndexAt(doc, from);
		// (A set mapped through blocks being wrapped keeps places for the ones in the middle, which are inside a block now and draw nothing.)
		if (starts[i] === from && at(i).inside === DecorationSet.empty) entries.set(i, { own: at(i).own, inside: set.children[k + 2] as DecorationSet });
	}
	sparse.set(set, out);
	return out;
}

/** Blocks `from` up to `to` of the new document. */
type Range = { from: number; to: number };

/** What the browser and a change left as it was: `before` blocks at the page's start, `after` at its end. */
type Same = { before: number; after: number };
function sameBlocks(was: Node, now: Node): Same {
	const most = Math.min(was.childCount, now.childCount);
	let before = 0;
	while (before < most && was.child(before) === now.child(before)) before++;
	let after = 0;
	while (after < most - before && was.child(was.childCount - 1 - after) === now.child(now.childCount - 1 - after)) after++;
	return { before, after };
}

/** The runs of blocks to draw again, in order, or null when the whole page should be. */
function runsToDraw(page: Desc, now: Node, innerDeco: unknown): { runs: Range[]; same: Same } | null {
	const was = page.node!;
	const old = setsOf(page.innerDeco);
	const next = setsOf(innerDeco);
	if (!old || !next) return null;
	const same = sameBlocks(was, now);
	const grew = now.childCount - was.childCount;
	const oldEnd = was.childCount - same.after;
	const found: Range[] = [];
	/** Block `i` of the new document. */
	const add = (i: number) => {
		const last = found[found.length - 1];
		if (last && last.to === i) last.to++;
		else if (!last || i < last.from || i >= last.to) found.push({ from: i, to: i + 1 });
	};
	/** Block `i` of the document before; one the change took out or remade is in the changed run. */
	const addOld = (i: number) => {
		if (i < same.before) add(i);
		else if (i >= oldEnd) add(i + grew);
	};
	if (same.before < oldEnd || same.before < now.childCount - same.after) found.push({ from: same.before, to: now.childCount - same.after });

	// The sets kept by block, a plugin's before beside its own now (every plugin gives one, in one order).
	const kept = (sets: Source[]) => sets.filter((s): s is Source & BlockDecorations => (s as DecorationSet) instanceof BlockDecorations);
	const keptOld = kept(old);
	const keptNext = kept(next);
	if (keptOld.length !== keptNext.length) return null;
	for (let k = 0; k < keptOld.length; k++) {
		const a = keptOld[k].entries;
		const b = keptNext[k].entries;
		if (a === b || (!keptOld[k].filled && !keptNext[k].filled)) continue;
		if (a.length !== was.childCount || b.length !== now.childCount) return null;
		for (let i = 0; i < same.before; i++) if (a[i] !== b[i] && !sameEntry(a[i], b[i])) add(i);
		for (let i = oldEnd; i < was.childCount; i++) if (a[i] !== b[i + grew] && !sameEntry(a[i], b[i + grew])) add(i + grew);
	}

	// The others: the few blocks each decorates.
	const loose = (sets: Source[]) => sets.filter((s) => !((s as DecorationSet) instanceof BlockDecorations));
	const looseOld = loose(old);
	const looseNext = loose(next);
	const paired = looseOld.length === looseNext.length;
	const besideWidgets = (s: Sparse, doc: Node, put: (i: number) => void) => {
		for (const pos of s.widgets) {
			const i = childIndexAt(doc, pos);
			if (i > 0) put(i - 1);
			if (i < doc.childCount) put(i);
		}
	};
	for (let k = 0; k < Math.max(looseOld.length, looseNext.length); k++) {
		const a = k < looseOld.length ? sparseOf(looseOld[k], was) : undefined;
		const b = k < looseNext.length ? sparseOf(looseNext[k], now) : undefined;
		if (a === null || b === null) return null;
		if (a) {
			besideWidgets(a, was, addOld);
			for (const [i, entry] of a.entries) {
				const to = i < same.before ? i : i >= oldEnd ? i + grew : -1;
				if (to >= 0 && (!paired || !b || !sameEntry(entry, b.entries.get(to) ?? NO_ENTRY))) add(to);
			}
		}
		if (b) {
			besideWidgets(b, now, add);
			for (const [i, entry] of b.entries) {
				const from = i < same.before ? i : i >= now.childCount - same.after ? i - grew : -1;
				if (from < 0 || !paired || !a || !sameEntry(a.entries.get(from) ?? NO_ENTRY, entry)) add(i);
			}
		}
	}

	// What the browser typed into, before ProseMirror read it.
	if (page.dirty) {
		let i = 0;
		for (const child of page.children) {
			if (child.dirty) {
				if (!child.node) return null;
				addOld(i);
			}
			if (child.node) i++;
		}
	}

	found.sort((a, b) => a.from - b.from || a.to - b.to);
	const runs: Range[] = [];
	let blocks = 0;
	for (const r of found) {
		const last = runs[runs.length - 1];
		if (last && r.from <= last.to) {
			blocks += Math.max(0, r.to - last.to);
			last.to = Math.max(last.to, r.to);
		} else {
			runs.push({ ...r });
			blocks += r.to - r.from;
		}
	}
	// Most of the page is changed: going through it once is no slower.
	return blocks * 2 > now.childCount ? null : { runs, same };
}

/** Where ProseMirror puts a run's elements in order: nowhere, `putInOrder` does it. */
const NOWHERE = { firstChild: null as globalThis.Node | null, insertBefore: () => {} };

/** Takes everything before the run's first block for one block, drawn and never changed, so the run's places are the page's. */
function filler(size: number): Desc & Node {
	const it = { nodeSize: size, size, marks: [] as never[], children: [] as Desc[], dirty: 0, isLeaf: true, dom: { parentNode: null as globalThis.Node | null }, node: null as unknown, matchesNode: (node: unknown) => node === it, matchesWidget: () => false, matchesMark: () => false };
	it.node = it;
	return it as unknown as Desc & Node;
}

/** Runs ProseMirror's update on `drawn` (what shows of a run of blocks) to show `blocks`, which start at `start`. Gives what shows now, and whether elements came, went or moved. */
function drawRun(page: Desc, view: EditorView, drawn: Desc[], blocks: Node[], start: number, innerDeco: Source, local: Decoration[]): { drawn: Desc[]; moved: boolean } {
	const lead = start > 0 ? [filler(start)] : [];
	const list = [...(lead as Node[]), ...blocks];
	const size = blocks.reduce((sum, b) => sum + b.nodeSize, start);
	const content = { size, childCount: list.length, child: (i: number) => list[i] };
	let matched = false;
	let moved = false;
	const node = {
		content,
		childCount: list.length,
		child: content.child,
		inlineContent: false,
		isBlock: true,
		// ProseMirror asks this once every block has its description, right before it puts elements in order.
		get isTextblock() {
			matched = true;
			return false;
		},
	};
	const run = Object.create(page, {
		parent: { value: page },
		posAtStart: { value: 0 },
		dirty: { value: 0 },
		node: { value: node },
		innerDeco: { value: { locals: () => local, forChild: (offset: number, child: Node) => (offset < start ? DecorationSet.empty : innerDeco.forChild(offset, child)) } },
		children: { value: [...lead, ...drawn], writable: true },
		contentDOM: {
			get() {
				if (!matched) return page.contentDOM;
				moved = true;
				return NOWHERE;
			},
		},
	}) as Desc;
	for (const child of run.children) child.parent = run;
	try {
		page.updateChildren.call(run, view, 0);
	} finally {
		for (const child of run.children) child.parent = page;
	}
	return { drawn: run.children.slice(lead.length), moved };
}

/** Puts the elements of `drawn` in order between two that stay, and takes out any other there. */
function putInOrder(view: Inside, parent: HTMLElement, drawn: Desc[], after: globalThis.Node | null, end: globalThis.Node | null): void {
	let dom = after ? after.nextSibling : parent.firstChild;
	let written = false;
	const drop = () => {
		const next = dom!.nextSibling;
		parent.removeChild(dom!);
		dom = next;
		written = true;
	};
	for (const { dom: el } of drawn) {
		if (el.parentNode === parent) {
			while (dom && dom !== end && dom !== el) drop();
			if (dom === el) {
				dom = el.nextSibling;
				continue;
			}
		}
		parent.insertBefore(el, dom);
		written = true;
	}
	while (dom && dom !== end) drop();
	if (written && view.trackWrites === parent) view.trackWrites = null;
}

/** The decorations on the page itself in `from`…`to`, in the order ProseMirror sorts them: by place, then as the plugins come. */
function localIn(sets: Source[], doc: Node, run: Range, from: number, to: number): Decoration[] {
	const out: Decoration[] = [];
	const starts = startsOf(doc);
	for (const set of sets) {
		if ((set as DecorationSet) instanceof BlockDecorations) {
			const { entries } = set as unknown as BlockDecorations;
			for (let i = run.from; i < run.to; i++) for (const d of entries[i].own) out.push((d as unknown as { copy(from: number, to: number): Decoration }).copy(starts[i], starts[i + 1]));
		} else for (const d of set.local) if (d.from >= from && d.to <= to) out.push(d);
	}
	return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Draws `now` on the page from what shows, run by run. False when it's left to ProseMirror, with nothing touched. */
function updateRuns(page: Desc, now: Node, outerDeco: unknown, innerDeco: Source, view: Inside): boolean {
	const was = page.node;
	if (!was || !page.contentDOM || page.dirty > CHILD_DIRTY || now.childCount < pageUpdate.from || !was.childCount || !now.sameMarkup(was)) return false;
	// Something else (an extension of the browser's) took a block off the page: the whole update puts it back.
	if (page.contentDOM.childNodes.length < page.children.length) return false;
	const plan = runsToDraw(page, now, innerDeco);
	if (!plan) return false;
	const { runs, same } = plan;
	const grew = now.childCount - was.childCount;
	const oldOf = (i: number) => (i <= same.before ? i : i - grew);

	// Where each run's blocks are in the list of what's drawn, which has the widgets between blocks too.
	const places: Range[] = [];
	if (page.children.length === was.childCount) for (const r of runs) places.push({ from: oldOf(r.from), to: r.to >= now.childCount - same.after ? r.to - grew : r.to });
	else {
		const index = new Int32Array(was.childCount + 1);
		let i = 0;
		page.children.forEach((child, c) => {
			if (child.node && i < was.childCount) index[i++] = c;
		});
		if (i !== was.childCount) return false;
		index[i] = page.children.length;
		for (const r of runs) {
			const to = r.to >= now.childCount - same.after ? r.to - grew : r.to;
			places.push({ from: oldOf(r.from) === 0 ? 0 : index[oldOf(r.from)], to: index[to] });
		}
	}
	// Something is drawn that isn't a block or a widget (a mark around blocks).
	for (const [k, p] of places.entries()) {
		const first = oldOf(runs[k].from);
		const beside = page.children[p.from - 1];
		if (p.from > p.to || (p.from > 0 && !beside?.node?.eq(was.child(first - 1)))) return false;
		if ([beside, page.children[p.to]].some((d) => d && d.dom.parentNode !== page.contentDOM)) return false;
		for (let c = p.from; c < p.to; c++) if (!page.children[c].node && !('widget' in page.children[c])) return false;
	}

	const sets = setsOf(innerDeco)!;
	const starts = startsOf(now);
	page.updateOuterDeco(outerDeco);
	page.node = now;
	page.innerDeco = innerDeco;
	let shift = 0;
	runs.forEach((run, k) => {
		const from = places[k].from + shift;
		const to = places[k].to + shift;
		const blocks: Node[] = [];
		for (let i = run.from; i < run.to; i++) blocks.push(now.child(i));
		const { drawn, moved } = drawRun(page, view, page.children.slice(from, to), blocks, starts[run.from], innerDeco, localIn(sets, now, run, starts[run.from], starts[run.to]));
		if (moved) putInOrder(view, page.contentDOM!, drawn, page.children[from - 1]?.dom ?? null, page.children[to]?.dom ?? null);
		if (drawn.length === to - from) drawn.forEach((d, c) => (page.children[from + c] = d));
		else page.children = page.children.slice(0, from).concat(drawn, page.children.slice(to));
		shift += drawn.length - (to - from);
	});
	page.dirty = 0;
	return true;
}

/**
 * Called once a view's change is drawn and before its selection is: the browser lays the page out
 * for the selection, so classes the drawn blocks still need are given here and not after, which
 * would lay it out twice. The view's DOM observer is stopped meanwhile.
 */
export const onDrawn = new WeakMap<EditorView, () => void>();

const PARTS = ['update', 'updateChildren', 'updateOuterDeco'] as const;
let told = false;

/**
 * Makes `view` draw changes by the blocks they touch. Call it again after each update: when
 * ProseMirror draws the page anew (other node views), what it draws from is new too.
 */
export function drawByBlock(view: EditorView): void {
	const page = (view as Inside).docView;
	if (!page || Object.hasOwn(page, 'update')) return;
	if (!PARTS.every((name) => typeof page[name] === 'function') || !Array.isArray(page.children) || !('innerDeco' in page) || !page.node) {
		if (!told) console.error('page update: the view has no docView of the kind this draws with (renamed in a prosemirror-view upgrade?), so long pages are drawn whole on every change.');
		told = true;
		return;
	}
	const whole = page.update;
	const plugins = { state: view.state.plugins };
	/** A block's own code threw while the page was drawn, so what shows is part of a change: the next is drawn whole. */
	let unfinished = false;
	page.update = function (node, outerDeco, innerDeco, v) {
		const known = !unfinished && plugins.state === v.state.plugins;
		plugins.state = v.state.plugins;
		unfinished = true;
		const short = known && updateRuns(page, node, outerDeco, innerDeco as Source, v as Inside);
		pageUpdate[short ? 'short' : 'whole']++;
		const drawn = short || whole.call(page, node, outerDeco, innerDeco, v);
		unfinished = false;
		if (drawn) onDrawn.get(v)?.();
		return drawn;
	};
}
