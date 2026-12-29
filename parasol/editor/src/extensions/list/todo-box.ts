/**
 * A to-do's box as a real checkbox for screen readers: a `role="checkbox"` with its state,
 * at the start of each to-do row, over the box the stylesheet draws (editor-doc.css). It takes no
 * room and no pointer: a mouse press still lands on the drawn box (plugin.ts), and the caret never
 * stops on it. A screen reader's own press (a click with no pointer under it) checks the to-do,
 * as Mod+Enter does from the keyboard.
 *
 */
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { Decoration, type EditorView } from 'prosemirror-view';
import { toggleTodosAt } from './todo';
import { decorateAll, forView, redecorate, type BlockDecorations } from '../../core/decorations';
import { nodesIn } from '../../model/blocks';

function box(checked: boolean) {
	return (view: EditorView, getPos: () => number | undefined) => {
		const el = document.createElement('span');
		el.className = 'pm-todo-box';
		el.contentEditable = 'false';
		el.setAttribute('role', 'checkbox');
		el.setAttribute('aria-checked', String(checked));
		el.setAttribute('aria-label', 'Done');
		el.addEventListener('click', (e) => {
			e.preventDefault();
			const at = getPos();
			if (at === undefined || !view.editable) return;
			const tr = toggleTodosAt(view.state, [at - 1]);
			if (tr) view.dispatch(tr);
		});
		return el;
	};
}

/** The to-do boxes in a span of the page (only the blocks a change touched). */
function boxes(doc: PMNode, span: { from: number; to: number }): Decoration[] {
	const decos: Decoration[] = [];
	nodesIn(doc, span.from, span.to, (node, pos) => {
		if (node.type.name !== 'flat_list_item') return !node.isTextblock;
		if (node.attrs.kind === 'todo') {
			const checked = !!node.attrs.checked;
			decos.push(Decoration.widget(pos + 1, box(checked), { side: -1, ignoreSelection: true, stopEvent: () => true, key: `todo-box-${checked}` }));
		}
		return false;
	});
	return decos;
}

/** The to-do rows' checkboxes. */
export function todoBoxPlugin(): Plugin<BlockDecorations> {
	return new Plugin<BlockDecorations>({
		state: {
			init: (_, state) => decorateAll(state.doc, boxes),
			apply: (tr, prev) => redecorate(prev, tr, boxes),
		},
		props: {
			decorations(state) {
				return forView(this.getState(state));
			},
		},
	});
}
