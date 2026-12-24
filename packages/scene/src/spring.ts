/** A critically damped spring: reaches its goal as fast as possible without overshooting. */
export class Spring {
  velocity = 0;

  constructor(
    public value: number,
    public goal = value,
  ) {}

  snap(value = this.goal): void {
    this.value = this.goal = value;
    this.velocity = 0;
  }

  /** Exact solution over `dt` seconds, stable for any step. `omega` is the natural frequency in 1/s. */
  step(dt: number, omega: number): number {
    const offset = this.value - this.goal;
    const impulse = this.velocity + omega * offset;
    const decay = Math.exp(-omega * dt);
    this.value = this.goal + (offset + impulse * dt) * decay;
    this.velocity = (this.velocity - omega * impulse * dt) * decay;
    return this.value;
  }
}
