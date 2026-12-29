/**
 * A press below the last block puts the caret on a line there: on the page's last block
 * when that is already an empty line of text, else on a new paragraph after it (text, a picture, a
 * divider at the end). The box selection's margin press calls it when the press didn't become a box.
 */
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

/** An empty line of text to type on (not code, which is something of its own when empty). */
export const isBlankLine = (node: Node | null | undefined): node is Node => !!node && node.isTextblock && node.content.size === 0 && !node.type.spec.code;

/** The caret goes on a line at the end of the page: the empty one there, else a new one. */
export function lineAtEnd(view: EditorView): void {
	const { doc } = view.state;
	if (isBlankLine(doc.lastChild)) {
		view.dispatch(view.state.tr.setSelection(TextSelection.near(doc.resolve(doc.content.size - 1), -1)).scrollIntoView());
	} else {
		const at = doc.content.size;
		const tr = view.state.tr.insert(at, view.state.schema.nodes.paragraph.create());
		view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1), 1)).scrollIntoView());
	}
	view.focus();
}

/**
 * True for a press below the page's last block, across the page's width, on the page itself or
 * what holds it (not on something else in the margin, like a list of backlinks under the page).
 */
export function pressBelowLastBlock(view: EditorView, e: MouseEvent): boolean {
	if (!view.editable || e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
	const target = e.target instanceof Element ? e.target : null;
	if (!target || !target.contains(view.dom)) return false;
	const last = view.dom.lastElementChild;
	if (!last) return false;
	const page = view.dom.getBoundingClientRect();
	return e.clientX >= page.left && e.clientX <= page.right && e.clientY > last.getBoundingClientRect().bottom;
}
