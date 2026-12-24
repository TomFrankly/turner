export type Side = 'left' | 'right';

/** One sheet in the air. It stands for leaves `first`..`last`, several of them during a riffle. */
export interface Flight {
  readonly id: number;
  readonly first: number;
  readonly last: number;
  /** The stack it is heading for. */
  side: Side;
  landed: boolean;
}

/**
 * Keeps account of where every leaf is: resting on the left, in the air, or resting on the right.
 *
 * Leaves cannot pass through one another, so the airborne ones form a contiguous run in page order,
 * and those bound for the left always precede those bound for the right.
 */
export class LeafLedger {
  readonly leafCount: number;
  readonly flights: Flight[] = [];
  private left: number;
  private right: number;
  private nextId = 1;

  constructor(leafCount: number, leavesTurned = 0) {
    this.leafCount = leafCount;
    this.left = this.right = Math.max(0, Math.min(leafCount, leavesTurned));
  }

  /** Leaves [0, restingLeft) lie on the left. */
  get restingLeft(): number {
    return this.left;
  }

  /** Leaves [restingRight, leafCount) lie on the right. */
  get restingRight(): number {
    return this.right;
  }

  /** Leaves that lie on the left once everything in the air has landed. */
  get spread(): number {
    let spread = this.left;
    for (const flight of this.flights) if (flight.side === 'left') spread = flight.last + 1;
    return spread;
  }

  /**
   * The sheet that turning toward `side` would move: one in the air that has to be sent back if
   * there is one, otherwise up to `count` leaves off the opposite stack. Undefined at the ends.
   */
  launch(side: Side, count = 1): Flight | undefined {
    const airborne = this.returnable(side);
    if (airborne) {
      this.redirect(airborne, side);
      return airborne;
    }
    let first: number;
    let last: number;
    if (side === 'left') {
      first = this.right;
      last = Math.min(this.leafCount, first + count) - 1;
      if (last < first) return undefined;
      this.right = last + 1;
    } else {
      last = this.left - 1;
      first = Math.max(0, this.left - count);
      if (last < first) return undefined;
      this.left = first;
    }
    const flight: Flight = { id: this.nextId++, first, last, side, landed: false };
    if (side === 'left') this.flights.push(flight);
    else this.flights.unshift(flight);
    return flight;
  }

  /** The airborne sheet nearest to changing its mind in favour of `side`. */
  returnable(side: Side): Flight | undefined {
    if (side === 'left') return this.flights.find((f) => f.side === 'right');
    for (let i = this.flights.length - 1; i >= 0; i--) {
      if (this.flights[i]!.side === 'left') return this.flights[i];
    }
    return undefined;
  }

  /** Changes where a sheet is bound for; sheets that would be in its way are sent along. */
  redirect(flight: Flight, side: Side): void {
    const at = this.flights.indexOf(flight);
    const from = side === 'left' ? 0 : at;
    const to = side === 'left' ? at : this.flights.length - 1;
    for (let i = from; i <= to; i++) {
      const f = this.flights[i]!;
      if (f.side !== side) {
        f.side = side;
        f.landed = false;
      }
    }
  }

  /**
   * Records a landing. A sheet joins its stack only when those beneath it have, so the sheets that
   * leave the air are passed to `onSettle`: none, one or several.
   */
  land(flight: Flight, onSettle?: (flight: Flight) => void): void {
    flight.landed = true;
    while (this.flights[0]?.landed && this.flights[0].side === 'left') {
      const settled = this.flights.shift()!;
      this.left = settled.last + 1;
      onSettle?.(settled);
    }
    for (let f = this.flights.at(-1); f?.landed && f.side === 'right'; f = this.flights.at(-1)) {
      this.flights.pop();
      this.right = f.first;
      onSettle?.(f);
    }
  }
}

/** The spread on which a page is visible: even pages are on the right, odd ones on the left. */
export function spreadOfPage(pageIndex: number, leafCount: number): number {
  return Math.max(0, Math.min(leafCount, Math.ceil(pageIndex / 2)));
}

/**
 * How many leaves the next sheet of a riffle carries with `remaining` still to go. A long way off
 * they go over by the handful, and the last few one at a time.
 */
export function riffleChunk(remaining: number): number {
  return Math.max(1, Math.ceil((remaining - 3) / 5));
}
