export type Side = 'left' | 'right';

/** Leaves `first`..`last` in the air together: a single one, or a block of them. */
export interface Flight {
  readonly id: number;
  first: number;
  last: number;
  /** Moves as a solid block. */
  readonly block: boolean;
  /** The stack it is heading for. */
  side: Side;
  landed: boolean;
  /** It has been heard to come down. */
  touched: boolean;
}

export const leavesIn = (flight: Flight): number => flight.last - flight.first + 1;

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
    const flight: Flight = {
      id: this.nextId++,
      first,
      last,
      block: last > first,
      side,
      landed: false,
      touched: false,
    };
    if (side === 'left') this.flights.push(flight);
    else this.flights.unshift(flight);
    return flight;
  }

  /** Lays every leaf on one side or the other, with none left in the air. */
  lay(leavesTurned: number): void {
    this.flights.length = 0;
    this.left = this.right = leavesTurned;
  }

  /** The airborne sheet nearest to changing its mind in favour of `side`. */
  returnable(side: Side): Flight | undefined {
    if (side === 'left') return this.flights.find((f) => f.side === 'right');
    for (let i = this.flights.length - 1; i >= 0; i--) {
      if (this.flights[i]!.side === 'left') return this.flights[i];
    }
    return undefined;
  }

  /**
   * Parts a block in the air. The `count` leaves on its `side` become a block of their own, which is returned;
   * both are still bound for where the whole one was.
   */
  split(flight: Flight, side: Side, count: number): Flight {
    const at = this.flights.indexOf(flight);
    const part: Flight = { ...flight, id: this.nextId++ };
    if (side === 'left') {
      part.last = flight.first + count - 1;
      flight.first = part.last + 1;
      this.flights.splice(at, 0, part);
    } else {
      part.first = flight.last - count + 1;
      flight.last = part.first - 1;
      this.flights.splice(at + 1, 0, part);
    }
    return part;
  }

  /** Adds to a block in the air the leaves next to it, which are bound for the same side. */
  merge(block: Flight, other: Flight): void {
    block.first = Math.min(block.first, other.first);
    block.last = Math.max(block.last, other.last);
    block.landed = block.touched = false;
    this.flights.splice(this.flights.indexOf(other), 1);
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
        f.landed = f.touched = false;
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

/** Up to this many leaves are turned one by one. */
export const FEW = 6;

/**
 * How many leaves to take next with `remaining` still to turn. A hand skipping far takes them all in one
 * block, but for a few loose ones that follow, so that the arrival can be seen.
 */
export function nextHandful(remaining: number): number {
  if (remaining <= FEW) return 1;
  return remaining - (remaining < 12 ? 2 : 3);
}

/** Seconds in which a hand turns over a block of leaves: thicker ones are heavier. */
export function blockTime(leaves: number): number {
  return 1.1 + 0.25 * Math.min(1, leaves / 250);
}
