/**
 * Scrolling: ProseMirror's scroll-into-view (`tr.scrollIntoView()`, arrow keys,
 * typing) becomes a block step: when the caret comes within 48px of an edge, the page moves so the
 * caret's whole block shows with 48px to spare, in a 150ms ease-out that retargets while a key is
 * held. The same scroller serves undo (a jump that only happens off screen, history), centring for
 * jumps, and anything else that scrolls: see scroll.ts and animator.ts.
 */
import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Extension } from '../../core/extension';
import { scrollToCaret } from './scroll';
import { revealPlugin } from './reveal';

export { scrollToCaret, scrollToPos, scrollToElement, scrollToSpan, paneOf, scrollerOf, setCover, type ScrollMode, type ScrollOptions } from './scroll';
export { findTarget, markPlace, registerRevealable, revealPlugin, reveal, revealIn, REVEAL_MS, type Found, type RevealTarget } from './reveal';
export { animateBy, ahead, nudge, reducedMotion, scrolling, stopScroll } from './animator';
export { REVEAL_INSET, STEP_MARGIN, STEP_MS, centreDelta, centreDuration, revealDelta, stepDelta, type Span } from './geometry';

const held = new WeakSet<EditorView>();

/**
 * Runs `fn` with ProseMirror's scroll-into-view ignored on `view`: for a command whose transactions
 * ask to scroll to a selection it doesn't choose (y-prosemirror's undo) and that scrolls its own way after.
 */
export function withoutScrolling<T>(view: EditorView, fn: () => T): T {
	held.add(view);
	try {
		return fn();
	} finally {
		held.delete(view);
	}
}

export function scrollPlugin(): Plugin {
	return new Plugin({
		props: {
			// When the caret can't be measured, ProseMirror's own scroll runs.
			handleScrollToSelection: (view) => held.has(view) || scrollToCaret(view) >= 0,
		},
	});
}

export const scroll: Extension = {
	name: 'scroll',
	// -100: a fallback; any extension that scrolls its own way (a table cell, a canvas) goes first.
	// The reveal mark beside it (reveal.ts).
	plugins: () => [
		{ plugin: scrollPlugin(), priority: -100 },
		{ plugin: revealPlugin(), priority: -100 },
	],
};
