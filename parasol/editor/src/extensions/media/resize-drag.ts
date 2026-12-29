/**
 * Dragging a picture's side handle. The pointer is captured by the handle, the new width is drawn
 * once a frame (the document doesn't change while dragging), and the width is stored once, when
 * the pointer lets go: one undo step per resize. Escape puts the picture back as it was.
 */
import { centerResize } from './width';

export type ResizeTarget = {
	/** The picture's frame (what gets wider) and the page width it is a percent of. */
	frame: HTMLElement;
	container: HTMLElement;
	/** Draws a width (a percent) while dragging; null puts back the stored one. */
	preview(width: number | null): void;
	/** The drag ended: the width to store, or null when it was cancelled or never moved. */
	done(width: number | null): void;
};

/** Starts a resize from a press on the `side` handle; returns false when there is nothing to size. */
export function startResize(e: PointerEvent, side: 'left' | 'right', t: ResizeTarget): boolean {
	const startWidth = t.frame.getBoundingClientRect().width;
	const container = t.container.getBoundingClientRect().width;
	if (e.button !== 0 || startWidth <= 0 || container <= 0) return false;
	e.preventDefault();
	const handle = e.currentTarget as HTMLElement;
	const id = e.pointerId;
	const win = handle.ownerDocument.defaultView ?? window;
	handle.setPointerCapture?.(id);

	let width: number | null = null;
	let frame = 0;
	const draw = () => {
		frame = 0;
		t.preview(width);
	};
	const move = (ev: PointerEvent) => {
		if (ev.pointerId !== id) return;
		width = centerResize({ startWidth, container, startX: e.clientX, x: ev.clientX, side });
		if (!frame) frame = win.requestAnimationFrame(draw);
	};
	const end = (keep: boolean) => {
		handle.removeEventListener('pointermove', move);
		handle.removeEventListener('pointerup', up);
		handle.removeEventListener('pointercancel', cancel);
		handle.removeEventListener('lostpointercapture', cancel);
		win.removeEventListener('keydown', key, true);
		if (frame) win.cancelAnimationFrame(frame);
		if (handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
		t.preview(null);
		t.done(keep ? width : null);
	};
	const up = (ev: PointerEvent) => ev.pointerId === id && end(true);
	const cancel = (ev: PointerEvent) => ev.pointerId === id && end(false);
	const key = (ev: KeyboardEvent) => {
		if (ev.key !== 'Escape') return;
		ev.preventDefault();
		ev.stopPropagation();
		end(false);
	};
	handle.addEventListener('pointermove', move);
	handle.addEventListener('pointerup', up);
	handle.addEventListener('pointercancel', cancel);
	handle.addEventListener('lostpointercapture', cancel);
	win.addEventListener('keydown', key, true);
	return true;
}
