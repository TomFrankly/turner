/**
 * Moves a value to a goal along the path of least jerk, as a hand does (Flash and Hogan 1985). It can be sent
 * elsewhere at any time, and takes its speed and acceleration along.
 */
export class Glide {
  value: number;
  velocity = 0;
  private acceleration = 0;
  private time = 0;
  private duration = 0;
  private goal = 0;
  private readonly c = new Float64Array(6);

  constructor(value: number) {
    this.value = value;
  }

  get done(): boolean {
    return this.time >= this.duration;
  }

  /** Seconds until the goal is reached. */
  get remaining(): number {
    return Math.max(0, this.duration - this.time);
  }

  copy(other: Glide): this {
    this.value = other.value;
    this.velocity = other.velocity;
    this.acceleration = other.acceleration;
    this.time = other.time;
    this.duration = other.duration;
    this.goal = other.goal;
    this.c.set(other.c);
    return this;
  }

  to(goal: number, duration: number): void {
    const { c, value, velocity, acceleration } = this;
    const T = duration;
    const d = goal - value - velocity * T - (acceleration * T * T) / 2;
    const e = -(velocity + acceleration * T) * T;
    const f = -acceleration * T * T;
    c[0] = value;
    c[1] = velocity;
    c[2] = acceleration / 2;
    c[3] = (10 * d - 4 * e + f / 2) / T ** 3;
    c[4] = (-15 * d + 7 * e - f) / T ** 4;
    c[5] = (6 * d - 3 * e + f / 2) / T ** 5;
    this.goal = goal;
    this.time = 0;
    this.duration = duration;
  }

  step(dt: number): void {
    if (this.done) return;
    this.time = Math.min(this.duration, this.time + dt);
    if (this.done) {
      this.value = this.goal;
      this.velocity = this.acceleration = 0;
      return;
    }
    const { c, time: t } = this;
    this.value = c[0]! + t * (c[1]! + t * (c[2]! + t * (c[3]! + t * (c[4]! + t * c[5]!))));
    this.velocity = c[1]! + t * (2 * c[2]! + t * (3 * c[3]! + t * (4 * c[4]! + t * 5 * c[5]!)));
    this.acceleration = 2 * c[2]! + t * (6 * c[3]! + t * (12 * c[4]! + t * 20 * c[5]!));
  }
}
