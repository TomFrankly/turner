/**
 * Making, leaving and opening toggles, and the keys in and around one:
 *
 *   `> `           at the start of a line: the line becomes an open toggle, its text the summary
 *   Enter          in the summary: the text after the caret becomes the first block inside, and
 *                  the toggle opens; at the start of a summary with text, a line above the toggle
 *   Enter          on an empty last line inside: that line leaves the toggle
 *   Backspace      at the start of the summary: back to a paragraph, its blocks nested under it
 *                  (anywhere else in the summary it deletes a character, as in any line)
 *   Delete         at the end of the summary: the next block's text joins the summary: an open toggle's first block, a closed (or empty) one's block under it
 *   Mod+Enter      in the summary, anywhere in its blocks, or on selected toggles: opens or closes
 *                  it (no edit); closing it from inside puts the caret at the end of its summary
 *   Mod+Alt+T      opens every toggle, or closes them all when every one is open
 *
 * Nothing edits a closed toggle's hidden blocks (Notion's rule):
 *   Backspace      at the start of the block under a closed toggle: its text joins the summary
 *   arrows         step over a closed toggle's blocks
 *
 * A toggle made from a block takes the blocks nested under it inside, as Notion's does.
 */
import { InputRule } from 'prosemirror-inputrules';
import { Fragment, type Node, type Schema } from 'prosemirror-model';
import { NodeSelection, Selection, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { ruleRefused } from '../../core/input-rules';
import { blockAt, keptBlockAttrs } from '../../model/blocks';
import { depthOf, keepDepth, withDepth } from '../../model/depth';
import { hasBlockSelection, selectedBlocks } from '../box-select';
import { groupEnd } from '../list';
import { bodyStart, hiddenBy, isOpen, isToggle, setToggles, toggleKey, togglesIn, type ToggleMeta } from './state';
import { SUMMARY, TOGGLE } from './schema';

/** The toggle whose summary holds the caret, or null. */
export function summaryAt(state: EditorState): { pos: number; node: Node } | null {
	const { $from } = state.selection;
	if ($from.parent.type.name !== SUMMARY || $from.depth < 2) return null;
	return { pos: $from.before(-1), node: $from.node(-1) };
}

/** A toggle at `depth` with this summary text and these blocks, carrying `attrs` (a colour). */
export function makeToggle(state: { schema: Schema }, summary: Fragment, body: Node[], attrs: Record<string, unknown> = {}, depth = 0): Node {
	const { [TOGGLE]: toggle, [SUMMARY]: head } = state.schema.nodes;
	return toggle.create(keepDepth(toggle, depth, attrs), [head.create(null, summary), ...body]);
}

/** The text of a block as a summary's: its inline content, or its plain text where that doesn't fit (code). */
function summaryText(state: { schema: Schema }, block: Node): Fragment {
	const head = state.schema.nodes[SUMMARY];
	if (!block.type.spec.code && head.validContent(block.content)) return block.content;
	return block.textContent ? Fragment.from(state.schema.text(block.textContent)) : Fragment.empty;
}

/**
 * In `tr`, turns the text block holding `pos` into an open toggle, its text the summary and the
 * caret where it was; the blocks nested under it go inside (a level out, as they were under it).
 * False (and `tr` untouched) where it can't.
 */
export function toggleBlockAt(tr: Transaction, pos: number): boolean {
	const schema = tr.doc.type.schema;
	const toggleType = schema.nodes[TOGGLE];
	const $from = tr.doc.resolve(pos);
	const block = blockAt($from);
	if (!toggleType || !block || !block.node.isTextblock || $from.parent !== block.node) return false;
	const c = block.container;
	if (!c.node.canReplaceWith(block.index, block.index + 1, toggleType)) return false;
	const end = groupEnd(c.node, block.index);
	const base = depthOf(block.node);
	const body: Node[] = [];
	for (let i = block.index + 1; i < end; i++) body.push(withDepth(c.node.child(i), depthOf(c.node.child(i)) - base - 1));
	const made = makeToggle({ schema }, summaryText({ schema }, block.node), body, keptBlockAttrs(block.node), base);
	let to = block.pos + block.node.nodeSize;
	for (let i = block.index + 1; i < end; i++) to += c.node.child(i).nodeSize;
	tr.replaceWith(block.pos, to, made);
	const offset = Math.min($from.parentOffset, made.firstChild!.content.size);
	tr.setSelection(TextSelection.create(tr.doc, block.pos + 2 + offset));
	setToggles(tr, { open: [block.pos] });
	return true;
}

/**
 * Turns the caret's text block into an open toggle, its text the summary; the blocks nested
 * under it go inside (a level out, as they were under it).
 */
export const wrapInToggle: Command = (state, dispatch) => {
	const tr = state.tr;
	if (!toggleBlockAt(tr, state.selection.from)) return false;
	if (dispatch) dispatch(tr.scrollIntoView());
	return true;
};

/**
 * `> ` at the start of a line makes it a toggle, open, the caret staying in its summary (Notion's
 * shortcut; `"` makes a quote). A list row's nested rows come inside.
 */
export const toggleRule = () =>
	new InputRule(/^>\s$/, (state, _match, start, end) => {
		if (ruleRefused(state, start, end)) return null;
		const tr = state.tr.delete(start, end);
		return toggleBlockAt(tr, start) ? tr.scrollIntoView() : null;
	});

/** The toggle whose summary holds the caret becomes a paragraph, with its blocks nested under it. */
export const unwrapToggle: Command = (state, dispatch) => {
	const t = summaryAt(state);
	if (!t) return false;
	if (dispatch) {
		const { paragraph } = state.schema.nodes;
		const base = depthOf(t.node);
		const blocks: Node[] = [paragraph.create(keepDepth(paragraph, base, keptBlockAttrs(t.node)), t.node.firstChild!.content)];
		t.node.forEach((child, _o, i) => i > 0 && blocks.push(withDepth(child, base + 1 + depthOf(child))));
		const tr = state.tr.replaceWith(t.pos, t.pos + t.node.nodeSize, Fragment.from(blocks));
		tr.setSelection(TextSelection.create(tr.doc, t.pos + 1 + state.selection.$from.parentOffset));
		dispatch(tr.scrollIntoView());
	}
	return true;
};

/** The toggle the caret is in, nearest first: the one whose summary holds it, else the one whose blocks it's in. */
function toggleAround(state: EditorState): number | null {
	const t = summaryAt(state);
	if (t) return t.pos;
	const $head = state.selection.$head;
	for (let d = $head.depth; d > 0; d--) if (isToggle($head.node(d)) && $head.index(d) > 0) return $head.before(d);
	return null;
}

/**
 * Mod+Enter: opens or closes the toggle the caret is in (its summary or its blocks; closing it
 * from inside puts the caret at the end of its summary). With blocks selected, the selected
 * toggles: all open if any is closed, else all closed; false when none of them is a toggle, so a
 * to-do's ⌘↵ goes on. Not an edit.
 */
export const flipToggleAtCaret: Command = (state, dispatch) => {
	if (hasBlockSelection(state)) {
		const picked = selectedBlocks(state).filter((pos) => isToggle(state.doc.nodeAt(pos)));
		if (!picked.length) return false;
		if (dispatch) {
			const shut = picked.filter((pos) => !isOpen(state, pos));
			dispatch(shut.length ? setToggles(state.tr, { open: shut }) : setToggles(caretOutOf(state, new Set(picked)), { close: picked }));
		}
		return true;
	}
	const pos = toggleAround(state);
	if (pos === null) return false;
	if (dispatch) {
		const tr = isOpen(state, pos) ? caretOutOf(state, new Set([pos])) : state.tr;
		dispatch(tr.setMeta(toggleKey, { flip: pos } satisfies ToggleMeta));
	}
	return true;
};

/**
 * Enter in a summary. At the start of one with text: an empty line above the toggle. Anywhere
 * else: the text after the caret becomes the first block inside, the caret goes there and the
 * toggle opens (an empty first line already there is used rather than another added).
 */
export const enterFromSummary: Command = (state, dispatch) => {
	const t = summaryAt(state);
	if (!t) return false;
	const { $from, $to } = state.selection;
	if ($to.parent !== $from.parent) return false;
	const { paragraph } = state.schema.nodes;
	const summary = t.node.firstChild!;
	if (state.selection.empty && $from.parentOffset === 0 && summary.content.size > 0) {
		const $at = state.doc.resolve(t.pos);
		if (!$at.parent.canReplaceWith($at.index(), $at.index(), paragraph)) return false;
		if (dispatch) {
			const tr = state.tr.insert(t.pos, paragraph.create(keepDepth(paragraph, depthOf(t.node))));
			tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map($from.pos)));
			dispatch(tr.scrollIntoView());
		}
		return true;
	}
	if (dispatch) {
		const after = summary.content.cut($to.parentOffset);
		const tr = state.tr.delete($from.pos, $from.end());
		const start = bodyStart(t.pos, tr.doc.nodeAt(t.pos)!);
		const first = tr.doc.nodeAt(start);
		const reuse = !after.size && first?.type === paragraph && first.content.size === 0 && !depthOf(first);
		if (!reuse) tr.insert(start, paragraph.create(null, after));
		tr.setSelection(TextSelection.create(tr.doc, start + 1));
		dispatch(setToggles(tr, { open: [t.pos] }).scrollIntoView());
	}
	return true;
};

/** Enter on an empty paragraph that is the last block inside a toggle: it moves out, under the toggle. */
export const exitToggleOnEnter: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	const { paragraph } = state.schema.nodes;
	if (!empty || $from.parent.type !== paragraph || $from.parent.content.size || $from.depth < 2) return false;
	const toggle = $from.node(-1);
	if (!isToggle(toggle) || $from.index(-1) !== toggle.childCount - 1) return false;
	if (dispatch) {
		const line = $from.before();
		const end = $from.after(-1);
		const tr = state.tr.delete(line, line + $from.parent.nodeSize);
		const at = end - $from.parent.nodeSize;
		tr.insert(at, paragraph.create(keepDepth(paragraph, depthOf(toggle))));
		tr.setSelection(TextSelection.create(tr.doc, at + 1));
		dispatch(tr.scrollIntoView());
	}
	return true;
};

/** Backspace at the start of a summary turns its toggle back into a paragraph. */
export const unwrapOnBackspace: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	if (!empty || $from.parentOffset !== 0) return false;
	return unwrapToggle(state, dispatch);
};

/**
 * Delete at the end of a summary brings the next block up into it: in an
 * open toggle its first block, in a closed one (or one with nothing inside) the block under the
 * toggle, which stays closed. One undo step. What comes up:
 *
 *   a line (text, a heading, a list row)   its text joins the summary, the caret where they meet;
 *                                          an inner first block's nested blocks come out a level
 *                                          (they were under it), the line under the toggle's stay
 *                                          nested under the toggle, as Backspace's join leaves them
 *   code, a quote, a toggle, a table…      nothing joins: the caret goes to the start of its text
 *   a divider, an image, a page block      it's selected, so a second Delete removes it
 *   nothing (the toggle is last)           nothing happens (never the hidden blocks)
 */
export const joinOnDelete: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	const t = summaryAt(state);
	if (!t || !empty || $from.parentOffset !== $from.parent.content.size) return false;
	const inside = isOpen(state, t.pos) && t.node.childCount > 1;
	const $t = state.doc.resolve(t.pos);
	const container = inside ? t.node : $t.parent;
	const index = inside ? 1 : $t.index() + 1;
	const pos = inside ? bodyStart(t.pos, t.node) : t.pos + t.node.nodeSize;
	const target = container.maybeChild(index);
	if (!target) return true;
	if (!dispatch) return true;
	const tr = state.tr;
	if (target.isTextblock && !target.type.spec.code) {
		if (inside) {
			// Its nested blocks come out a level, as it goes.
			const end = groupEnd(container, index);
			let at = pos + target.nodeSize;
			for (let i = index + 1; i < end; i++) {
				const child = container.child(i);
				tr.replaceWith(at, at + child.nodeSize, withDepth(child, Math.max(0, depthOf(child) - 1)));
				at += child.nodeSize;
			}
		}
		tr.delete(pos, pos + target.nodeSize).insert($from.pos, summaryText(state, target));
		tr.setSelection(TextSelection.create(tr.doc, $from.pos));
	} else if (target.isAtom) tr.setSelection(NodeSelection.create(tr.doc, pos));
	else tr.setSelection(Selection.near(tr.doc.resolve(pos + 1), 1));
	dispatch(tr.scrollIntoView());
	return true;
};

/**
 * Backspace at the start of the block under a closed toggle: its text goes to the end of the
 * toggle's summary, the caret where they meet, as Notion does, and the hidden blocks stay as they
 * are. A list row, code, or a block nested under the toggle is left to its own Backspace.
 */
export const joinSummaryOnBackspace: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	const block = $from.parent;
	if (!empty || $from.parentOffset !== 0 || $from.depth < 1 || !block.isTextblock || block.type.spec.code) return false;
	if (block.type.name === SUMMARY || block.type.name === 'flat_list_item') return false;
	const index = $from.index(-1);
	if (index === 0) return false;
	const toggle = $from.node(-1).child(index - 1);
	const pos = $from.before() - toggle.nodeSize;
	if (!isToggle(toggle) || toggle.childCount < 2 || isOpen(state, pos) || depthOf(block) > depthOf(toggle)) return false;
	if (dispatch) {
		const end = pos + toggle.firstChild!.nodeSize;
		const blockPos = $from.before();
		const tr = state.tr.delete(blockPos, blockPos + block.nodeSize).insert(end, block.content);
		tr.setSelection(TextSelection.create(tr.doc, end));
		dispatch(tr.scrollIntoView());
	}
	return true;
};

/**
 * An arrow at the edge of a text block whose next stop (that way) is hidden in a closed toggle:
 * the caret steps over the toggle's blocks, to the end of its summary going back, past the toggle
 * going on.
 */
export const stepOverHidden = (dir: 'up' | 'down' | 'left' | 'right'): Command =>
	function overHidden(state, dispatch, view) {
		const { $head, empty } = state.selection;
		if (!empty || !$head.parent.isTextblock || $head.depth < 1) return false;
		const forward = dir === 'down' || dir === 'right';
		const atEdge =
			dir === 'left' ? $head.parentOffset === 0 : dir === 'right' ? $head.parentOffset === $head.parent.content.size : view ? view.endOfTextblock(dir) : forward ? $head.parentOffset === $head.parent.content.size : $head.parentOffset === 0;
		if (!atEdge) return false;
		const next = Selection.findFrom(state.doc.resolve(forward ? $head.after() : $head.before()), forward ? 1 : -1, true);
		const hidden = next ? hiddenBy(state, next.from) : null;
		if (hidden === null) return false;
		const toggle = state.doc.nodeAt(hidden)!;
		const to = forward ? Selection.findFrom(state.doc.resolve(hidden + toggle.nodeSize), 1, true) : TextSelection.create(state.doc, hidden + toggle.firstChild!.nodeSize);
		// Nothing past it: the caret stays (the key is still the editor's, or the browser would go into the hidden blocks).
		if (to && dispatch) dispatch(state.tr.setSelection(to).scrollIntoView());
		return true;
	};

/** The caret out of the blocks of toggles about to close: to the end of the outermost one's summary. */
function caretOutOf(state: EditorState, closing: Set<number>, tr = state.tr) {
	const $head = state.selection.$head;
	for (let d = 1; d <= $head.depth; d++) {
		const pos = $head.before(d);
		if (closing.has(pos) && $head.index(d) > 0) {
			tr.setSelection(TextSelection.create(tr.doc, pos + $head.node(d).firstChild!.nodeSize));
			break;
		}
	}
	return tr;
}

/** Opens every toggle on the page, or closes them all when every one is open already (Mod+Alt+T). Not an edit. */
export const flipAllToggles: Command = (state, dispatch) => {
	const all = togglesIn(state.doc);
	if (!all.length) return false;
	if (dispatch) {
		const shut = all.filter((t) => !isOpen(state, t.pos));
		if (shut.length) dispatch(setToggles(state.tr, { open: shut.map((t) => t.pos) }));
		else {
			const close = all.map((t) => t.pos);
			dispatch(setToggles(caretOutOf(state, new Set(close)), { close }).scrollIntoView());
		}
	}
	return true;
};

/** The chevron: opens or closes the toggle at `pos`. Closing it with the caret inside puts the caret at the end of its summary. */
export function flipToggle(view: EditorView, pos: number) {
	const { state } = view;
	if (!isToggle(state.doc.nodeAt(pos))) return;
	const tr = isOpen(state, pos) ? caretOutOf(state, new Set([pos])) : state.tr;
	view.dispatch(tr.setMeta(toggleKey, { flip: pos } satisfies ToggleMeta));
}

/** An empty line inside the open toggle at `pos`, after its blocks, with the caret in it (the empty toggle's "Click to add a block"). */
export function addBlockInside(view: EditorView, pos: number) {
	const { state } = view;
	const node = state.doc.nodeAt(pos);
	if (!isToggle(node)) return;
	const at = pos + node.nodeSize - 1;
	const tr = state.tr.insert(at, state.schema.nodes.paragraph.create());
	tr.setSelection(TextSelection.create(tr.doc, at + 1));
	view.dispatch(tr.scrollIntoView());
	view.focus();
}
