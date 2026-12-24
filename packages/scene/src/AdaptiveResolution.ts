/** Frames per decision; long enough to ride out a texture upload or a garbage collection. */
const WINDOW = 45;
const SLOW_MS = 1000 / 48;
const FAST_MS = 1000 / 57;

/**
 * Lowers the pixel ratio while frames run long and raises it again when there is room. Every retreat
 * from a raised ratio doubles the wait before the next attempt, so that it settles.
 */
export class AdaptiveResolution {
  private readonly frames: number[] = [];
  private patience = 4;
  private calm = 0;
  private raised = false;

  constructor(
    public ratio: number,
    private readonly min: number,
    private readonly max: number,
  ) {}

  /** Records a frame. Returns true when `ratio` has changed. */
  sample(frameMs: number): boolean {
    // Hidden tabs and breakpoints are not slow frames.
    if (frameMs > 250) return false;
    this.frames.push(frameMs);
    if (this.frames.length < WINDOW) return false;
    this.frames.sort((a, b) => a - b);
    const median = this.frames[WINDOW >> 1]!;
    this.frames.length = 0;

    if (median > SLOW_MS && this.ratio > this.min) {
      if (this.raised) this.patience *= 2;
      this.raised = false;
      this.calm = 0;
      this.ratio = Math.max(this.min, this.ratio * Math.max(0.7, Math.sqrt(1000 / 60 / median)));
      return true;
    }
    if (median < FAST_MS && this.ratio < this.max) {
      if (++this.calm < this.patience) return false;
      this.calm = 0;
      this.raised = true;
      this.ratio = Math.min(this.max, this.ratio * 1.15);
      return true;
    }
    this.calm = 0;
    return false;
  }
}
