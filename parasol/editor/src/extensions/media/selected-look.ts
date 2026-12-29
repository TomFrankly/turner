/**
 * When a selected picture looks selected. A click shows its ring at once. Arrowing onto it shows
 * the ring only once the selection has stayed there a moment, so holding an arrow key past
 * pictures doesn't flash a ring on each, while a picture the caret stops on still shows it is
 * selected (Backspace there removes it).
 *
 * A 400ms grace for the pointer, with the settle delay added for the keyboard.
 */

import { HIDE_SELECTION } from '../../core/hidden-selection';

/** A selection this soon after a press on the picture is the press's. */
export const POINTER_GRACE_MS = 400;
/** A selection that came another way shows after this long, if it is still there. */
export const SETTLE_MS = 250;

export class SelectedLook {
	private pressedAt = -Infinity;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(private el: HTMLElement) {
		el.addEventListener('pointerdown', this.onPress);
	}

	/** The picture was selected (its view's `selectNode`): the browser's own highlight on it goes at once. */
	select(): void {
		this.clear();
		this.el.classList.add(HIDE_SELECTION);
		if (performance.now() - this.pressedAt <= POINTER_GRACE_MS) this.show();
		else this.timer = setTimeout(() => this.show(), SETTLE_MS);
		this.pressedAt = -Infinity;
	}

	/** The selection left it (`deselectNode`). */
	deselect(): void {
		this.clear();
		this.el.classList.remove('is-selected', HIDE_SELECTION);
	}

	destroy(): void {
		this.clear();
		this.el.removeEventListener('pointerdown', this.onPress);
	}

	private show() {
		this.timer = null;
		this.el.classList.add('is-selected');
	}
	private clear() {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
	}
	private onPress = (e: PointerEvent) => {
		if (e.button === 0) this.pressedAt = performance.now();
	};
}
