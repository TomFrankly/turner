import { Spring } from '@turner/scene';
import { LARGEST } from './notes.ts';
import { during, type Spot } from './spots.ts';

// The pile of notebooks in an open folder. One that is looked for is drawn out and laid on
// top. Those above it give way to the other side, so that neither has to go far, or out of the picture.

/** More than this many only make the pile higher. */
export const SHOWN = 6;
/** Air between two that lie on each other, cm. */
const AIR = 0.06;
/** Seconds from the pile to its top. */
export const MOVE = 0.46;
/** How long the reader has to point at a line, so that nothing moves for lines that are only passed over, s. */
const LINGER = 0.07;
/**
 * How far one is drawn out, and how far those above it give way: together past each other, however they lie. Beside a
 * list it goes to the right, and above one toward it, where a narrow picture has room.
 */
const APART = {
  beside: { out: { x: 5.5, y: 0 }, away: { x: 5.5 - LARGEST.width - 2.8, y: 0 } },
  below: { out: { x: 0, y: 3 - LARGEST.height - 2 }, away: { x: 0, y: 3 } },
} as const;
/** Shares of the way: out, up and back over the pile. */
const OUT = [0, 0.46] as const;
const UP = [0.4, 0.68] as const;
const BACK = [0.56, 1] as const;
/** Above what is on top while it comes over it, cm. */
const OVER = 1.2;
/** How fast others drop, 1/s. */
const DROP = 26;

const wobble = (i: number, by: number) => 2 * ((i * by + 0.31) % 1) - 1;

interface Mover {
  i: number;
  t: number;
  /** Height that it was drawn out at. */
  from: number;
  /** Those that lay above it. */
  above: ReadonlySet<number>;
}

/** Counts notebooks from 0, and measures from the middle of the foot of the pile. */
export class Pile {
  /** From the top. */
  private readonly order: number[];
  private readonly heights: Spring[];
  /** Where the list is. */
  list: keyof typeof APART = 'beside';
  private mover: Mover | null = null;
  /** What lay at the foot, if one that was not shown is drawn out in its place. */
  private replaced: number | null = null;
  private wish: number | null = null;
  /** By how much the others are raised, so that a thick one can take the place of the lowest. */
  private room = 0;
  private waited = 0;

  /**
   * @param thickness of each, cm
   * @param first numbers of those on top, if they have been shuffled before
   */
  constructor(
    private readonly thickness: readonly number[],
    first: readonly number[] = [],
  ) {
    const all = thickness.map((_, i) => i);
    this.order = [...new Set([...first.filter((i) => i in thickness), ...all])];
    this.heights = all.map(() => new Spring(0));
    this.settle();
    for (const height of this.heights) height.snap();
  }

  /** From the top. */
  get ranks(): readonly number[] {
    return this.order;
  }

  /** The one that is being drawn out and laid on top. */
  get moving(): number | null {
    return this.mover?.i ?? null;
  }

  get height(): number {
    return this.order.slice(0, SHOWN).reduce((sum, i) => sum + this.thickness[i]! + AIR, 0);
  }

  /** Those that can be seen, or are about to be. */
  get shown(): readonly number[] {
    return this.order.slice(0, this.count);
  }

  /** Has one brought to the top; the last wish counts. @param at once, without waiting whether it is meant */
  want(i: number | null, atOnce = false): void {
    if (i !== this.wish) this.waited = 0;
    this.wish = i;
    if (atOnce) this.waited = LINGER;
  }

  /** Lays one on top without any movement. */
  put(i: number): void {
    this.finish();
    this.order.splice(this.order.indexOf(i), 1);
    this.order.unshift(i);
    this.settle();
    for (const height of this.heights) height.snap();
  }

  /** Whether one lies on top, or is clear of the others on its way there. */
  isFree(i: number): boolean {
    return this.mover ? this.mover.i === i && this.mover.t > UP[1] : this.order[0] === i;
  }

  /** Whether one is drawn. */
  shows(i: number): boolean {
    if (this.mover?.i === i) return true;
    return i !== this.replaced && this.order.indexOf(i) < this.count;
  }

  /** @param haste how much faster than usual @param held nothing may come over the pile yet */
  step(dt: number, haste = 1, held = false): boolean {
    let moving = false;
    if (this.wish !== null && this.order[0] !== this.wish) {
      moving = true;
      this.waited += dt;
    }
    if (!this.mover) {
      const wanted = moving && this.waited >= LINGER ? this.wish : null;
      this.raise(wanted === null ? 0 : this.roomFor(wanted));
      if (wanted !== null && this.isClear) this.begin(wanted);
    }
    const { mover } = this;
    if (mover) {
      moving = true;
      const to = mover.t + (dt * haste) / MOVE;
      mover.t = held ? Math.max(mover.t, Math.min(to, BACK[0])) : to;
      if (mover.t > OUT[1]) {
        this.room = 0;
        this.settle();
      }
      if (mover.t >= 1) this.finish();
    }
    for (const height of this.heights) {
      if (height.value === height.goal && !height.velocity) continue;
      moving = true;
      height.step(dt, DROP);
      if (Math.abs(height.value - height.goal) < 0.01 && Math.abs(height.velocity) < 0.1)
        height.snap();
    }
    return moving;
  }

  spot(i: number, out: Spot): Spot {
    this.home(i, out);
    const { mover } = this;
    if (!mover) return out;
    const { t, from, above } = mover;
    const isMover = mover.i === i;
    if (!isMover && !above.has(i)) return out;
    const back = during(t, BACK);
    const way = APART[this.list][isMover ? 'out' : 'away'];
    const share = during(t, OUT) - back;
    out.x += way.x * share;
    out.y += way.y * share;
    if (!isMover) return out;
    const top = this.heights[i]!.goal;
    out.z = from + (top + OVER - from) * during(t, UP) - OVER * back + this.thickness[i]! / 2;
    return out;
  }

  /** Where one lies in the pile, wherever it is on its way there. */
  home(i: number, out: Spot): Spot {
    out.x = wobble(i, 0.618) * 1;
    out.y = wobble(i, 0.41) * 0.4;
    out.z = this.heights[i]!.value + this.thickness[i]! / 2;
    out.roll = wobble(i, 0.27) * 0.045;
    out.lean = 0;
    return out;
  }

  private get count(): number {
    return SHOWN + (this.replaced === null ? 0 : 1);
  }

  private begin(i: number): void {
    const rank = this.order.indexOf(i);
    // From below what is shown it takes the place of the lowest.
    this.replaced = rank >= SHOWN ? this.order[SHOWN - 1]! : null;
    this.mover = {
      i,
      t: 0,
      from: this.replaced === null ? this.heights[i]!.value : 0,
      above: new Set(this.order.slice(0, Math.min(rank, SHOWN))),
    };
    this.order.splice(rank, 1);
    this.order.unshift(i);
    // Where it will be. The others stay until it is out.
    this.heights[i]!.snap(
      this.order.slice(1, SHOWN).reduce((sum, each) => sum + this.thickness[each]! + AIR, 0),
    );
  }

  /** What one from below those that are shown needs besides the place of the lowest. */
  private roomFor(i: number): number {
    if (this.order.indexOf(i) < SHOWN) return 0;
    return Math.max(0, this.thickness[i]! - this.thickness[this.order[SHOWN - 1]!]!);
  }

  private raise(room: number): void {
    if (room === this.room) return;
    this.room = room;
    this.settle();
  }

  /** Whether there is nothing on the move that one could run into. */
  private get isClear(): boolean {
    return this.shown.every((i) => {
      const { value, goal } = this.heights[i]!;
      return value > goal - AIR && (this.room > 0 || value < goal + AIR / 2);
    });
  }

  private finish(): void {
    if (!this.mover) return;
    const { i } = this.mover;
    this.mover = null;
    this.replaced = null;
    this.room = 0;
    this.settle();
    this.heights[i]!.snap();
  }

  private settle(): void {
    let height = 0;
    const shown = this.order.slice(0, SHOWN);
    for (const i of shown.reverse()) {
      this.heights[i]!.goal = height;
      height += this.thickness[i]! + AIR + (height ? 0 : this.room);
    }
    for (const i of this.order.slice(SHOWN)) this.heights[i]!.snap(0);
  }
}
