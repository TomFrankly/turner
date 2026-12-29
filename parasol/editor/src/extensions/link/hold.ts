/**
 * While the link field has focus, the text it will link stays marked in the page: the browser
 * hides the editor's selection once focus leaves it, so a grey stand-in (`pm-link-hold`,
 * editor-doc.css) shows what Enter will link. The format bar holds and lets go (`holdSelection`).
 */
import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { linkAround } from './commands';

const holdKey = new PluginKey<DecorationSet>('linkHold');

type Hold = { from: number; to: number } | 'clear';

function marks(doc: Node, from: number, to: number): DecorationSet {
	const found: Decoration[] = [];
	doc.nodesBetween(from, to, (node, pos) => {
		if (!node.isText) return;
		const start = Math.max(from, pos);
		const end = Math.min(to, pos + node.nodeSize);
		if (start < end) found.push(Decoration.inline(start, end, { class: 'pm-link-hold' }));
	});
	return DecorationSet.create(doc, found);
}

export const linkHoldPlugin = () =>
	new Plugin<DecorationSet>({
		key: holdKey,
		state: {
			init: () => DecorationSet.empty,
			apply(tr, held) {
				const meta = tr.getMeta(holdKey) as Hold | undefined;
				if (meta === 'clear') return DecorationSet.empty;
				if (meta) return marks(tr.doc, meta.from, meta.to);
				return tr.docChanged ? held.map(tr.mapping, tr.doc) : held;
			},
		},
		props: { decorations: (state) => holdKey.getState(state) },
	});

/**
 * Marks the selection, or the link the caret is in (on), or lets it go (off). Nothing happens in an
 * editor without the plugin.
 */
export function holdSelection(view: EditorView, on: boolean) {
	if (view.isDestroyed) return;
	const held = holdKey.getState(view.state);
	if (!held) return;
	const sel = view.state.selection;
	const around = sel.empty ? linkAround(view.state, sel.from) : null;
	const from = around?.from ?? sel.from;
	const to = around?.to ?? sel.to;
	if (on ? from === to : held === DecorationSet.empty) return;
	view.dispatch(view.state.tr.setMeta(holdKey, on ? { from, to } : 'clear').setMeta('addToHistory', false));
}
