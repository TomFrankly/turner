/**
 * Hides the browser's caret, and the color it gives selected text, while something else shows what
 * is selected: a block selected whole, a table's cells, a box of blocks (extensions/box-select), the
 * caret between two blocks.
 *
 * ProseMirror's way is a class on the page and a rule for everything in it, so the browser works out
 * the style of every element on the page again when one block is selected, and once more when it's
 * let go. Here the class (`pm-hide-selection`, editor-doc.css) is on what the selection is in: the
 * one block, or the container of the blocks it runs across. The page has it only when the selection
 * runs across blocks of its own, or is between two.
 *
 * A node selected by itself has ProseMirror's own class for it, whose rule hides the same (styles/prosemirror.css), so it gets
 * nothing here: a decoration has a node view's `update` called, and one that says no to it is made again, player and all.
 *
 * The browser's selection can be somewhere else than the editor's: it's moved only while the page has
 * focus, and Safari leaves it on a block the caret went beside. Only then is everything on the page
 * marked (`pm-hide-all-selection`), as before.
 */
import { NodeSelection, Plugin, type EditorState, type Selection } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { blockPos } from '../model/blocks';
import { forView, setIn } from './decorations';

export const HIDE_SELECTION = 'pm-hide-selection';
export const HIDE_ALL = 'pm-hide-all-selection';
const SELECTED_NODE = 'ProseMirror-selectednode';

type Hidden = { decorations: DecorationSet; page: boolean };
const NOTHING: Hidden = { decorations: DecorationSet.empty, page: false };
/** By selection: a selection belongs to one document. */
const known = new WeakMap<Selection, Hidden>();

function hiddenFor(selection: Selection): Hidden {
	if (selection instanceof NodeSelection) return NOTHING;
	const had = known.get(selection);
	if (had) return had;
	let { from, to } = selection;
	for (const { $from, $to } of selection.ranges) {
		from = Math.min(from, $from.pos);
		to = Math.max(to, $to.pos);
	}
	const doc = selection.$from.node(0);
	const $from = doc.resolve(from);
	const $to = doc.resolve(to);
	const depth = $from.sharedDepth(to);
	const parent = $from.node(depth);
	const first = $from.index(depth);
	const last = from === to ? first : $to.indexAfter(depth) - 1;
	const one = from < to && first === last && !parent.child(first).isText;
	const places: Decoration[] = [];
	const add = (at: number, size: number) => places.push(Decoration.node(at, at + size, { class: HIDE_SELECTION }));
	if (depth && !one) add($from.before(depth), parent.nodeSize);
	else if (from < to) for (let i = first; i <= last; i++) add($from.start(depth) + blockPos(parent, i), parent.child(i).nodeSize);
	const out = { decorations: forView(setIn(doc, places)), page: !depth && !one };
	known.set(selection, out);
	return out;
}

/** True when the browser has something on the page selected that no marked block holds. */
function leftOver(view: EditorView): boolean {
	const s = view.dom.ownerDocument.getSelection();
	const range = s?.rangeCount ? s.getRangeAt(0) : null;
	if (!range || range.collapsed || !view.dom.contains(range.commonAncestorContainer)) return false;
	const { startContainer: a, startOffset, endContainer: b, endOffset } = range;
	return [a.childNodes[startOffset] ?? a, b.childNodes[endOffset - 1] ?? b].some((at) => !(at instanceof Element ? at : at.parentElement)?.closest(`.pm-doc :is(.${HIDE_SELECTION}, .${SELECTED_NODE})`));
}

/** The plugins that have a page marked whole. */
const whole = new WeakMap<EditorView, Set<Plugin>>();

function hideAll(view: EditorView, by: Plugin, on: boolean): void {
	const all = whole.get(view) ?? new Set();
	if (on === all.has(by)) return;
	if (on) all.add(by);
	else all.delete(by);
	whole.set(view, all);
	view.dom.classList.toggle(HIDE_ALL, all.size > 0);
}

/** The class on what the selection is in, while `hides` says something else shows it. */
export function hideSelection(hides: (state: EditorState) => boolean): Plugin {
	const plugin: Plugin = new Plugin({
		view: (view) => {
			// ProseMirror's own class stays when the editor's selection moves without the browser's.
			const update = () => hideAll(view, plugin, (hides(view.state) || view.dom.classList.contains('ProseMirror-hideselection')) && leftOver(view));
			update();
			return { update };
		},
		props: {
			decorations: (state) => (hides(state) ? hiddenFor(state.selection).decorations : null),
			attributes: (state): Record<string, string> => (hides(state) && hiddenFor(state.selection).page ? { class: HIDE_SELECTION } : {}),
		},
	});
	return plugin;
}
