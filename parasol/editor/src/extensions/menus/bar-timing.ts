/**
 * When the format bar shows: not while the mouse is down (a drag that's still
 * selecting), then 200ms after the selection settles (the mouse comes up, or the last Shift+arrow).
 * Once it shows it follows the selection with no wait; it hides at once when there's nothing to
 * format. `suppressFormatBar(view, ms)` keeps it from showing on its own after a selection made by
 * code (a find result, a jump to a heading): for `ms`, and after that until the selection moves.
 * `showFormatBar(view)` shows it at once, without the wait (⌘K opening its link field).
 */
import type { Selection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

/** How long after the selection settles the bar shows. */
export const BAR_DELAY = 200;

export interface BarGate {
	/** The bar to show now (null while it waits), given the bar the selection would have. */
	pass<T>(bar: T | null, selection: Selection): T | null;
	/** Keeps the bar from showing on its own for `ms`, and after that until the selection moves. */
	suppress(ms: number, selection: Selection): void;
	/** Shows the bar at the next report, without the wait (if the selection has one). */
	show(): void;
	destroy(): void;
}

const gates = new WeakMap<EditorView, BarGate>();

/** Keeps the format bar from showing on its own after a selection made by code: for `ms`, then until the selection moves. */
export function suppressFormatBar(view: EditorView, ms: number) {
	gates.get(view)?.suppress(ms, view.state.selection);
	view.dispatch(view.state.tr.setMeta('remeasure', true));
}

/** Shows the format bar now, without the wait or a suppression, if the selection has one (a key that opens part of it). */
export function showFormatBar(view: EditorView) {
	gates.get(view)?.show();
	view.dispatch(view.state.tr.setMeta('remeasure', true));
}

/** The gate for one editor; `report` asks the menus to report again (the wait is over). */
export function barGate(view: EditorView, report: () => void, delay = BAR_DELAY): BarGate {
	let shown = false;
	let ready = false;
	let down = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let quietUntil = 0;
	let quietOn: Selection | null = null;
	let waitingOn: Selection | null = null;

	const cancel = () => {
		clearTimeout(timer);
		timer = undefined;
	};
	const wait = () => {
		cancel();
		timer = setTimeout(() => {
			timer = undefined;
			if (view.isDestroyed) return;
			ready = true;
			report();
		}, delay);
	};
	// A press in the text starts a new selection: the bar goes until the mouse comes up.
	const press = (event: MouseEvent) => {
		if (event.button !== 0) return;
		down = true;
		shown = false;
		cancel();
		report();
		document.addEventListener('mouseup', release, { capture: true, once: true });
	};
	const release = () => {
		down = false;
		// The click's own selection lands after mouseup: report then.
		requestAnimationFrame(() => !view.isDestroyed && report());
	};
	view.dom.addEventListener('mousedown', press);

	const gate: BarGate = {
		pass(bar, selection) {
			if (!bar) {
				cancel();
				// Focus in the bar itself (its link field) keeps it shown: back in the text, it's there at once.
				if (!document.activeElement?.closest('[data-format-bar]')) shown = ready = false;
				return null;
			}
			if (shown) return bar;
			if (ready) {
				ready = false;
				shown = true;
				return bar;
			}
			if (down) return null;
			// Quiet for the time given, and after it until the selection moves.
			if (quietOn && (Date.now() < quietUntil || selection.eq(quietOn))) return null;
			quietOn = null;
			// Wait for the selection to settle: each change starts the wait again.
			if (!timer || !waitingOn || !selection.eq(waitingOn)) wait();
			waitingOn = selection;
			return null;
		},
		suppress(ms, selection) {
			quietUntil = Date.now() + ms;
			quietOn = selection;
			shown = ready = false;
			cancel();
		},
		show() {
			cancel();
			quietOn = null;
			down = false;
			ready = true;
		},
		destroy() {
			cancel();
			view.dom.removeEventListener('mousedown', press);
			document.removeEventListener('mouseup', release, { capture: true });
			gates.delete(view);
		},
	};
	gates.set(view, gate);
	return gate;
}
