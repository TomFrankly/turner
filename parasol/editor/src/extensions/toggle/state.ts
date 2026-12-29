/**
 * Which toggles are open: the editor's to remember, not the page's. A plugin keeps a set of node
 * decorations, mapped through every change, so opening or closing one is no edit, no undo step and
 * no save. A page opens with its toggles closed (as a docs site shows them), and one that comes in
 * from outside (another window's edit) is closed too; a toggle made here
 * opens (Turn into, the `/` menu, a paste, an undo that brings one back), a moved one keeps its
 * state, and one opens by itself whenever the caret goes into its blocks (an undo, a find match, a
 * join), so the caret is never hidden.
 *
 * New toggles are told apart from moved or changed ones.
 */
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { forView } from '../../core/decorations';
import { RELOAD } from '../../core/runtime';
import { nodesIn } from '../../model/blocks';
import { changedRange } from '../../model/changes';
import { TOGGLE } from './schema';

/** Meta on a transaction: toggles (their starts, in its document) to open, to close, or to flip. */
export type ToggleMeta = { open?: number[]; close?: number[]; flip?: number };

export const toggleKey = new PluginKey<DecorationSet>('toggle');

export const isToggle = (node: Node | null | undefined): node is Node => node?.type.name === TOGGLE;

const openMark = (pos: number, node: Node) => Decoration.node(pos, pos + node.nodeSize, {}, { open: true });
const marksAt = (set: DecorationSet, pos: number) => set.find(pos, pos + 1, (spec) => !!spec.open).filter((d) => d.from === pos);

/** Is the toggle at `pos` open? Without the plugin (a test, a page shown read-only) every toggle is. */
export function isOpen(state: EditorState, pos: number): boolean {
	const set = toggleKey.getState(state);
	return !set || marksAt(set, pos).length > 0;
}

/** Where the blocks inside the toggle at `pos` start (past its summary). */
export const bodyStart = (pos: number, toggle: Node): number => pos + 1 + toggle.firstChild!.nodeSize;

/** Every toggle in the document: its start and node, outermost first. */
export function togglesIn(doc: Node): { pos: number; node: Node }[] {
	const out: { pos: number; node: Node }[] = [];
	doc.descendants((node, pos) => {
		if (isToggle(node)) out.push({ pos, node });
		return !node.isTextblock;
	});
	return out;
}

/** The outermost closed toggle whose blocks hide `pos`, or null when it shows. */
export function hiddenBy(state: EditorState, pos: number): number | null {
	const $pos = state.doc.resolve(pos);
	for (let d = 1; d <= $pos.depth; d++) {
		const before = $pos.before(d);
		if (isToggle($pos.node(d)) && $pos.index(d) > 0 && !isOpen(state, before)) return before;
	}
	return null;
}

/** Adds toggles to open or close to a transaction's meta, with what's there already. */
export function setToggles(tr: Transaction, change: ToggleMeta): Transaction {
	const meta = (tr.getMeta(toggleKey) as ToggleMeta | undefined) ?? {};
	return tr.setMeta(toggleKey, {
		open: [...(meta.open ?? []), ...(change.open ?? [])],
		close: [...(meta.close ?? []), ...(change.close ?? [])],
		flip: change.flip ?? meta.flip,
	} satisfies ToggleMeta);
}

/** Opens, in `tr`, every closed toggle that hides `pos` (a find match), outer ones too. False when none does. */
export function revealAt(state: EditorState, tr: Transaction, pos: number): boolean {
	const $pos = state.doc.resolve(pos);
	const open: number[] = [];
	for (let d = $pos.depth; d > 0; d--) {
		if (isToggle($pos.node(d)) && $pos.index(d) > 0 && !isOpen(state, $pos.before(d))) open.push($pos.before(d));
	}
	if (!open.length) return false;
	setToggles(tr, { open });
	return true;
}

type Was = { at: number | null; id: unknown; node: Node; open: boolean; used?: boolean };

/**
 * After a change: each toggle in the changed part is open if it was, and open if it is new (closed if it came
 * in from outside). The
 * same toggle is the one with its block id; else the one still in its place (block-ids giving a
 * copy its own id); else, for one that was taken out, the same node put back (a move before
 * block-ids has given it an id).
 */
function keepState(tr: Transaction, before: DecorationSet, after: DecorationSet): DecorationSet {
	const range = changedRange([tr]);
	if (!range) return after;
	const back = tr.mapping.invert();
	const size = tr.before.content.size;
	const from = Math.max(0, Math.min(back.map(range.from, -1), size));
	const to = Math.max(from, Math.min(back.map(range.to, 1), size));
	const was: Was[] = [];
	nodesIn(tr.before, from, to, (node, pos) => {
		if (node.type.name !== TOGGLE) return !node.isTextblock;
		const where = tr.mapping.mapResult(pos, 1);
		was.push({ at: where.deleted ? null : where.pos, id: node.attrs.id, node, open: marksAt(before, pos).length > 0 });
		return !node.isTextblock;
	});
	let out = after;
	nodesIn(tr.doc, range.from, range.to, (node, pos) => {
		if (node.type.name !== TOGGLE) return !node.isTextblock;
		const id = node.attrs.id;
		const free = was.filter((w) => !w.used);
		const same = (id ? free.find((w) => w.id === id) : undefined) ?? free.find((w) => w.at === pos) ?? free.find((w) => w.at === null && w.node.eq(node));
		if (same) same.used = true;
		const want = same ? same.open : !tr.getMeta(RELOAD);
		const have = marksAt(out, pos);
		if (want && !have.length) out = out.add(tr.doc, [openMark(pos, node)]);
		else if (!want && have.length) out = out.remove(have);
		return true;
	});
	return out;
}

export function togglePlugin(): Plugin<DecorationSet> {
	return new Plugin<DecorationSet>({
		key: toggleKey,
		state: {
			// A page opens with its toggles closed.
			init: () => DecorationSet.empty,
			apply(tr, set, _old, next) {
				let out = set.map(tr.mapping, tr.doc);
				if (tr.docChanged) out = keepState(tr, set, out);
				const mark = (pos: number, open: boolean) => {
					const node = tr.doc.nodeAt(pos);
					if (!isToggle(node)) return;
					const have = marksAt(out, pos);
					if (open && !have.length) out = out.add(tr.doc, [openMark(pos, node)]);
					else if (!open && have.length) out = out.remove(have);
				};
				const meta = tr.getMeta(toggleKey) as ToggleMeta | undefined;
				for (const pos of meta?.close ?? []) mark(pos, false);
				for (const pos of meta?.open ?? []) mark(pos, true);
				if (meta?.flip !== undefined) mark(meta.flip, !marksAt(out, meta.flip).length);
				// The caret is never hidden: a toggle whose blocks it went into opens.
				if (tr.selectionSet || tr.docChanged) {
					const $head = next.selection.$head;
					for (let d = $head.depth; d > 0; d--) if (isToggle($head.node(d)) && $head.index(d) > 0) mark($head.before(d), true);
				}
				return out;
			},
		},
		props: { decorations: (state) => forView(toggleKey.getState(state)) },
	});
}
