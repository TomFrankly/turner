/**
 * How paper behaves in the hand and in the air, as far as it is a matter of taste rather than of
 * physics. The values are read on every tick, so they can be tuned while pages are turning.
 */
export interface Feel {
  /**
   * How closely the fingertips follow the pointer: natural frequency of a critically damped spring,
   * 1/s; the lag is 2/ω. The calm value filters the hand's tremor and the pixel grid out of slow
   * movements, the brisk one applies from `briskSpeed` (cm/s) on.
   */
  calmResponse: number;
  briskResponse: number;
  briskSpeed: number;
  /**
   * Rate at which the free part of a held page gives up any motion of its own and goes along with the
   * hand, 1/s. The slowest swing of a page, some 2 Hz, needs 25 to be overdamped, the next one 60.
   */
  heldDamping: number;
  /** The same for waves shorter than about half a page, held or falling, 1/s. */
  rippleDamping: number;
  /** Rate at which a page let go stops flapping as it falls, 1/s. Its turning is not slowed. */
  fallDamping: number;
  /** Bending stiffness as a multiple of that of the paper. */
  stiffness: number;
  /** Speed at which a page falls through the air once under way, rad/s about the spine. */
  fallSpeed: number;
  /** Time in which a page let go gathers that speed, s. Also how long a push by the hand lasts. */
  inertia: number;
  /** Time in which a bent page let go gives up half of its bend, s. 0 lets it spring straight. */
  unbending: number;
  /** Angle above the stack at which the air caught beneath has halved the speed, rad. */
  landing: number;
  /**
   * How far the air holds the free edge back while a page falls: the pressure on it grows with this power
   * of the distance from the spine. 0 lets the sheet turn as one.
   */
  trail: number;
}

export const FEEL: Feel = {
  calmResponse: 71,
  briskResponse: 134,
  briskSpeed: 40,
  heldDamping: 97,
  rippleDamping: 215,
  fallDamping: 90,
  stiffness: 1.87,
  fallSpeed: 2.23,
  inertia: 0.22,
  unbending: 0.08,
  landing: 0.35,
  trail: 1,
};
