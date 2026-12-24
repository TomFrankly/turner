/**
 * Motion of a cover about its hinge, as a fraction: 0 shut, 1 resting open on the desk.
 *
 * A guiding hand gets the board moving with limited force, so it has weight, and the air trapped
 * beneath it slows it as it comes down. While held it is drawn to the pointer by a damped spring.
 */
export class CoverSwing {
  value: number;
  velocity = 0;
  target: 0 | 1;
  held = false;
  private pointer = 0;

  private static readonly speed = 1.9;
  private static readonly acceleration = 7;
  /** Approach speed per unit of distance left; the reciprocal is the time constant of the landing. */
  private static readonly cushion = 5.5;
  private static readonly grip = 260;

  constructor(value: 0 | 1) {
    this.value = value;
    this.target = value;
  }

  get atRest(): boolean {
    return !this.held && this.value === this.target && this.velocity === 0;
  }

  hold(value: number): void {
    this.held = true;
    this.pointer = Math.max(0, Math.min(1, value));
  }

  /** Lets go. A quick movement decides which way it falls, otherwise the side of the vertical. */
  release(): 0 | 1 {
    this.held = false;
    const leaning = this.value + 0.25 * this.velocity;
    this.target = leaning > 0.5 ? 1 : 0;
    return this.target;
  }

  step(dt: number): void {
    if (this.atRest) return;
    // Substeps keep the stiff grip spring stable at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      if (this.held) {
        const grip = CoverSwing.grip;
        this.velocity +=
          (grip * (this.pointer - this.value) - 2 * Math.sqrt(grip) * this.velocity) * h;
      } else {
        const left = this.target - this.value;
        const wanted =
          Math.sign(left) * Math.min(CoverSwing.speed, CoverSwing.cushion * Math.abs(left) + 0.02);
        // Braking near the end is the air's work and may be stronger than the hand's push.
        const braking = Math.abs(wanted) < Math.abs(this.velocity) && wanted * this.velocity > 0;
        const limit = CoverSwing.acceleration * (braking ? 3 : 1) * h;
        this.velocity += Math.max(-limit, Math.min(limit, wanted - this.velocity));
      }
      this.value += this.velocity * h;
      if (this.value <= 0 || this.value >= 1) {
        this.value = this.value <= 0 ? 0 : 1;
        this.velocity = 0;
      }
      if (
        !this.held &&
        Math.abs(this.target - this.value) < 5e-4 &&
        Math.abs(this.velocity) < 0.05
      ) {
        this.value = this.target;
        this.velocity = 0;
        return;
      }
    }
  }
}
