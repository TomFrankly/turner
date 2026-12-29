/**
 * A press in the gap between two of the page's blocks puts the caret in the nearer one's line, where the pointer is
 * along it, as Notion does. The box selection's margin press calls it when the press didn't become a box.
 */
import { Selection, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { docContainer } from '../../model/blocks';
import { drawnBlocks, firstWhere, type DrawnBlock } from '../../core/rects';

/** The page's blocks just above and below a press between them; null for a press beside a block, or before or after them all. */
function around(view: EditorView, y: number): [above: DrawnBlock, below: DrawnBlock] | null {
	const list = drawnBlocks(view, docContainer(view.state.doc));
	const i = firstWhere(list, (b) => b.rect.bottom > y);
	const below = list[i];
	if (!below || below.rect.top < y) return null;
	const above = list.slice(0, i).findLast((b) => b);
	return above ? [above, below] : null;
}

/** Where the caret goes in `b`, in the line on the side the press was: under the pointer, else at that end of its text. Null for a block with no text. */
function lineIn(view: EditorView, b: DrawnBlock, x: number, side: 'top' | 'bottom'): Selection | null {
	const { doc } = view.state;
	const node = doc.nodeAt(b.pos);
	if (!node) return null;
	const end = b.pos + node.nodeSize;
	const { left, right, top, bottom } = b.rect;
	const within = Math.min(2, (bottom - top) / 2);
	const at = view.posAtCoords({ left: Math.max(left + 1, Math.min(x, right - 1)), top: side === 'top' ? top + within : bottom - within });
	const $at = at && at.pos > b.pos && at.pos < end ? doc.resolve(at.pos) : null;
	if ($at?.parent.inlineContent) return TextSelection.create(doc, $at.pos);
	const found = side === 'top' ? Selection.findFrom(doc.resolve(b.pos), 1, true) : Selection.findFrom(doc.resolve(end), -1, true);
	return found && found.from > b.pos && found.to < end ? found : null;
}

/**
 * Puts the caret in the line nearest a press between two of the page's blocks, and focuses the editor. Of two blocks as
 * near, the one above; one with no text (a picture, a divider) leaves it to the other. False when the press
 * wasn't between two blocks, held a modifier key, or neither has text, and for a page that's only read.
 */
export function lineBetween(view: EditorView, e: MouseEvent): boolean {
	if (!view.editable || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
	const page = view.dom.getBoundingClientRect();
	const blocks = e.clientX >= page.left && e.clientX <= page.right ? around(view, e.clientY) : null;
	if (!blocks) return false;
	const [above, below] = blocks;
	const up = () => lineIn(view, above, e.clientX, 'bottom');
	const down = () => lineIn(view, below, e.clientX, 'top');
	const selection = e.clientY - above.rect.bottom <= below.rect.top - e.clientY ? (up() ?? down()) : (down() ?? up());
	if (!selection) return false;
	view.dispatch(view.state.tr.setSelection(selection));
	view.focus();
	return true;
}
