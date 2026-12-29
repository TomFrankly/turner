/**
 * How a click asks to open what it's on (a page block, a mention): `OpenRequest` from
 * @parasolui/tree, read from the event as a browser and Notion read it.
 *
 *   ⌘-click (Ctrl-click off a Mac), a middle-click   { newTab: true }
 *   ⌥-click (Alt-click)                               { peek: true }
 *   a plain click                                     {}
 *
 * And a click listener for the editor that opens a block on every direct click, not only the ones
 * ProseMirror reads as a click (a second click soon after the first, a press that moved a few
 * pixels, a middle-click), so `open` always hears it.
 */
import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { OpenRequest } from '@parasolui/tree';

export type { OpenRequest } from '@parasolui/tree';

/** How this click asks to open: a new tab, a peek, or here (`{}`). */
export function openRequestOf(event: MouseEvent): OpenRequest {
	if (event.button === 1 || event.metaKey || event.ctrlKey) return { newTab: true };
	if (event.altKey) return { peek: true };
	return {};
}

/**
 * Opens the things `selector` matches in this editor's text on a click or a middle-click, and keeps
 * ProseMirror from also selecting them. `open` gets the element and how the click asked, and returns
 * false when it can't open it (no service), so the click selects it as any atom. Shift+click is
 * left alone: it selects, as on any block. A double-click opens once.
 */
export function clickToOpen(selector: string, open: (el: HTMLElement, how: OpenRequest, view: EditorView) => boolean, canOpen: (el: HTMLElement, view: EditorView) => boolean): Plugin {
	const target = (view: EditorView, event: MouseEvent) => {
		const el = event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
		return el && view.dom.contains(el) && !event.shiftKey ? el : null;
	};
	const opens = (view: EditorView, event: MouseEvent) => {
		const el = target(view, event);
		if (!el || !open(el, openRequestOf(event), view)) return false;
		event.preventDefault();
		return true;
	};
	return new Plugin({
		props: {
			// ProseMirror's own reading of the click: taken (nothing selected) when it will open.
			handleClickOn(view, _pos, _node, _nodePos, event, direct) {
				const el = direct ? target(view, event) : null;
				return !!el && canOpen(el, view);
			},
			handleDOMEvents: {
				click: (view, event) => (event.button === 0 && event.detail <= 1 ? opens(view, event) : false),
				auxclick: (view, event) => (event.button === 1 ? opens(view, event) : false),
				// A middle press starts the browser's autoscroll (Windows, Linux): not on these.
				mousedown: (view, event) => {
					if (event.button === 1 && target(view, event) && canOpen(target(view, event)!, view)) event.preventDefault();
					return false;
				},
			},
		},
	});
}
