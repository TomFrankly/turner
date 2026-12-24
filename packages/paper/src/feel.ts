/**
 * How paper behaves in the hand and on landing, as far as it is a matter of taste rather than of
 * physics. The values are read on every tick, so they can be tuned while pages are turning.
 */
export const FEEL = {
  /**
   * How closely the fingertips follow the pointer: natural frequency of a critically damped spring,
   * 1/s; the lag is 2/ω. The calm value filters the hand's tremor and the pixel grid out of slow
   * movements, the brisk one applies from `briskSpeed` (cm/s) on.
   */
  calmResponse: 42,
  briskResponse: 80,
  briskSpeed: 40,
  /** Rate at which a held page stops swinging relative to the hand that carries it, 1/s. */
  heldDamping: 9,
  /** Rate at which a page let go stops flapping as it falls, 1/s. Its turning is not slowed. */
  fallDamping: 35,
  /**
   * Air cushion that a page comes down on, g/(cm²·s): the larger, the softer and slower the
   * landing. Real air between smooth plates gives about 0.3.
   */
  cushion: 1.2,
};
