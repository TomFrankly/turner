/** Which stack a leaf lies on (or is heading for), as seen by the reader. */
export type Side = 'left' | 'right';

/**
 * What the sheet comes to rest on, normally the two page stacks and the desk around them.
 * Book-local centimetres. The function may return different heights from one frame to the next; it is
 * sampled continuously, so it should be cheap and free of allocations.
 */
export interface SupportSurface {
  /** Height of the topmost solid thing at (x, z). */
  heightAt(x: number, z: number): number;
  /**
   * Where a leaf lying on this side has its point at `u` (0 spine, 1 fore-edge), if the owner knows.
   * Otherwise the sheet is draped over `heightAt`, which cannot describe leaves that lean back over
   * the gutter before they come down, as they do near the beginning and end of a thick book.
   */
  restPoint?(side: Side, u: number, out: { x: number; y: number }): void;
}

/** Physical constants of the paper, in centimetres, grams and seconds. */
export interface PaperMaterial {
  /** Mass per area, g/cm². 100 gsm is 0.01. */
  density: number;
  /** Flexural rigidity for bending around an axis parallel to the spine, dyn·cm. 1 mN·m = 10⁴ dyn·cm. */
  bendAcross: number;
  /** Flexural rigidity for bending around an axis perpendicular to the spine, dyn·cm. */
  bendAlong: number;
  /** Rigidity of the glued hinge at the gutter, dyn·cm per radian per cm of spine. */
  gutter: number;
  /** Share of its stiffness that the paper keeps right at the binding, where glue and folding soften it. */
  nearBinding: number;
  /** Coulomb friction against the support. */
  friction: number;
  /** Internal damping of bending motion, 1/s. */
  damping: number;
  /** Multiplies the aerodynamic drag of a flat plate. */
  airDrag: number;
}

export interface PaperSheetOptions {
  /** Spine to fore-edge, cm. */
  width: number;
  /** Head to foot, cm. */
  height: number;
  /** Grid points from the spine to the fore-edge. Default 21. */
  columns?: number;
  /** Grid points from head to foot. Default 29. */
  rows?: number;
  /** Where the bound edge sits, book-local cm. The edge runs parallel to z, centred on z = 0. Default (0, 0). */
  spine?: { x: number; y: number };
  /**
   * For a leaf bound by a coil, whose edge moves as it turns: where that edge is when the leaf leaves the
   * coil in the direction `angle`, rad from +x. Asked before every tick.
   */
  pivot?: (angle: number, out: { x: number; y: number }) => void;
  /** Stack on which the sheet starts. Default 'right'. */
  side?: Side;
  /** Default: a flat desk at y = 0. */
  support?: SupportSurface;
  /** The sheet never passes below this height, whatever the support says. Default 0. */
  deskHeight?: number;
  /** Gap kept between the sheet and what it lies on, cm. Default 0.01. */
  contactOffset?: number;
  material?: Partial<PaperMaterial>;
}

export interface TurnOptions {
  /** Seconds during which the hand carries the page before letting it fall. Default 0.55. */
  duration?: number;
  /** Where the hand holds the page: 0 head, 1 foot. Default 0.86, near the lower corner. */
  v?: number;
  /** How far the hand takes it: 0.5 is upright, 1 the other side. Default 0.64. */
  until?: number;
  /** Haste of the fall that follows, as a multiple of the usual speed. Default 1. */
  pace?: number;
  /** Height of the hand's arc relative to a comfortable one. Default 1. */
  lift?: number;
}
