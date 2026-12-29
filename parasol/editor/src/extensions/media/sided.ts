/**
 * Says on the page (`data-sided`) that one of its own blocks is a picture at the side, for the
 * stylesheet to end the page under it. Asking the browser (`:has()`) has it look through every
 * block of the page each time one is put in or taken out.
 */
import type { Node } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { changedSpan } from '../../model/changes';
import { pictureAlign } from './align';

const isSided = (node: Node) => node.type.name === 'image' && /^(?:left|right)$/.test(pictureAlign(node) ?? '');
const sidedIn = (doc: Node, first: number, last: number) => {
	let n = 0;
	for (let i = first; i <= last; i++) if (isSided(doc.child(i))) n++;
	return n;
};

export const sidedPlugin = () => {
	const plugin: Plugin<number> = new Plugin<number>({
		state: {
			init: (_, state) => sidedIn(state.doc, 0, state.doc.childCount - 1),
			apply(tr, count) {
				const span = tr.docChanged ? changedSpan([tr]) : null;
				if (!span) return count;
				const { before, doc } = tr;
				// The blocks past the span are the ones the page ended with before.
				return count - sidedIn(before, span.first, before.childCount - doc.childCount + span.last) + sidedIn(doc, span.first, span.last);
			},
		},
		props: { attributes: (state): Record<string, string> => (plugin.getState(state) ? { 'data-sided': '' } : {}) },
	});
	return plugin;
};
