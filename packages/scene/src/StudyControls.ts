import type { CameraRig } from './CameraRig.ts';

/** Radians turned by a drag across the full height of the frame. */
const TURN = 1.5;
/** A step of a mouse's wheel is longer than this, px, and a trackpad's report of a pinch shorter. */
const PINCH = 50;

/**
 * Pointer and wheel input for the camera. In the desk view a drag looks about; over an open book it
 * slides the page, and a drag with the right button or Shift looks about. Two fingers zoom, and tilt
 * the view when they move up or down together.
 *
 * Set `enabled` to false while something else owns the pointer, such as a page being turned; a drag
 * in progress is dropped at its next movement, whichever listener ran first.
 */
export class StudyControls {
  enabled = true;
  /**
   * Whether the wheel zooms while there is no open book in view. Set to false for a scene among other
   * content, which should scroll past it.
   */
  wheelAtDesk = true;
  private readonly touchAction: string;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private turning = false;
  private readonly abort = new AbortController();

  constructor(
    private readonly rig: CameraRig,
    private readonly element: HTMLElement,
  ) {
    this.touchAction = element.style.touchAction;
    element.style.touchAction = 'none';
    const options = { signal: this.abort.signal };
    element.addEventListener('pointerdown', this.onDown, options);
    element.addEventListener('contextmenu', (event) => event.preventDefault(), options);
    element.addEventListener('wheel', this.onWheel, { ...options, passive: false });
    window.addEventListener('pointermove', this.onMove, options);
    window.addEventListener('pointerup', this.onUp, options);
    window.addEventListener('pointercancel', this.onUp, options);
  }

  dispose(): void {
    this.abort.abort();
    this.element.style.touchAction = this.touchAction;
  }

  private readonly onDown = (event: PointerEvent): void => {
    if (!this.enabled) return;
    this.turning = this.rig.view === 'desk' || event.button === 2 || event.shiftKey;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  private readonly onMove = (event: PointerEvent): void => {
    const bounds = this.element.getBoundingClientRect();
    if (event.pointerType === 'mouse') {
      this.rig.glance(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        ((event.clientY - bounds.top) / bounds.height) * 2 - 1,
      );
    }
    if (!this.enabled) this.pointers.clear();
    const last = this.pointers.get(event.pointerId);
    if (!last) return;
    const dx = (event.clientX - last.x) / bounds.height;
    const dy = (event.clientY - last.y) / bounds.height;

    if (this.pointers.size === 2) {
      const before = this.spread();
      last.x = event.clientX;
      last.y = event.clientY;
      this.rig.zoom(before / Math.max(this.spread(), 1));
      this.rig.orbit((-dx * TURN) / 2, (dy * TURN) / 2);
      return;
    }
    last.x = event.clientX;
    last.y = event.clientY;
    if (this.turning) this.rig.orbit(-dx * TURN, dy * TURN);
    else this.rig.pan(-dx, -dy);
  };

  private readonly onUp = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (this.rig.view === 'desk' && !this.wheelAtDesk) return;
    // Even while a page is held, which is no time for the frame around to scroll away.
    event.preventDefault();
    if (!this.enabled) return;
    // Lines and pages (Firefox, some mice) to approximate pixels.
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    // A pinch on a trackpad arrives as a wheel event with ctrlKey and small deltas, unlike a wheel turned with Ctrl.
    const rate = event.ctrlKey && Math.abs(event.deltaY * unit) < PINCH ? 0.01 : 0.0011;
    this.rig.zoom(Math.exp(Math.max(-120, Math.min(120, event.deltaY * unit)) * rate));
  };

  /** Distance between two fingers, px. */
  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 1;
  }
}
