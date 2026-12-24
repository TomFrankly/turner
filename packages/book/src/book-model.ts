import { CoverSwing } from './cover-swing.ts';
import { LeafLedger, riffleChunk, type Flight, type Side } from './leaf-ledger.ts';

export type BookPhase = 'closed' | 'opening' | 'open' | 'closing';
export type CoverSide = 'front' | 'back';

export interface BookState {
  phase: BookPhase;
  /** Leaves lying on the left once every page has landed; the spread shows pages 2s-1 and 2s. */
  spread: number;
  /** Page index on each side of that spread, or null where the endpaper shows. */
  leftPage: number | null;
  rightPage: number | null;
  /** False while leaves are in the air. */
  settled: boolean;
  /** Which cover is uppermost when the book is closed, or is moving. */
  cover: CoverSide;
}

export interface BookModelListener {
  /** A sheet has left its stack, or one already in the air was sent the other way. */
  onLaunch(flight: Flight, riffling: boolean): void;
  onStateChange(): void;
  onSpreadChange(): void;
}

/** Seconds between successive leaves when several are turned in a row. */
const TURN_INTERVAL = 0.085;
/** Pages may start turning once the cover is this far open. */
const OPEN_ENOUGH = 0.96;

/**
 * What the book is doing, without any geometry: covers, leaves, and the wish to be on some spread.
 * Page turns are expressed as a target; `step` launches leaves toward it one after another.
 */
export class BookModel {
  readonly ledger: LeafLedger;
  readonly front = new CoverSwing(0);
  readonly back = new CoverSwing(1);
  /** Most sheets allowed in the air together. */
  readonly maxFlights: number;

  private readonly listener: BookModelListener;
  private target: number;
  private sinceLaunch = Infinity;
  private closeRequest: CoverSide | null = null;
  private phase: BookPhase = 'closed';
  private settled = true;
  private announced: number;
  private side: CoverSide = 'front';
  /** Sheet in the reader's hand. Nothing else is launched meanwhile. */
  private hand: Flight | null = null;

  constructor(
    leafCount: number,
    listener: BookModelListener,
    leavesTurned = 0,
    maxFlights = 6,
    open = false,
  ) {
    this.ledger = new LeafLedger(leafCount, leavesTurned);
    this.target = this.announced = this.ledger.spread;
    this.listener = listener;
    this.maxFlights = maxFlights;
    if (open) {
      this.front.value = this.front.target = 1;
      this.phase = 'open';
    }
  }

  get state(): BookState {
    const spread = this.target;
    return {
      phase: this.phase,
      spread,
      leftPage: spread > 0 ? 2 * spread - 1 : null,
      rightPage: spread < this.ledger.leafCount ? 2 * spread : null,
      settled: this.settled,
      cover: this.side,
    };
  }

  get currentPhase(): BookPhase {
    return this.phase;
  }

  get targetSpread(): number {
    return this.target;
  }

  /** The cover that last moved. */
  get cover(): CoverSwing {
    return this.side === 'front' ? this.front : this.back;
  }

  get coverSide(): CoverSide {
    return this.side;
  }

  get idle(): boolean {
    return (
      this.front.atRest &&
      this.back.atRest &&
      this.ledger.flights.length === 0 &&
      this.closeRequest === null &&
      this.target === this.ledger.spread
    );
  }

  open(): void {
    this.closeRequest = null;
    this.cover.target = 1;
    this.refreshPhase();
  }

  /** Shuts the book once all pages are down, by default over whichever cover is nearer. */
  close(side: CoverSide = this.target >= this.ledger.leafCount ? 'back' : 'front'): void {
    if (this.phase === 'closed') return;
    // With one cover on the move, that is the one to shut; the other has to stay down.
    if (this.phase !== 'open') side = this.side;
    this.closeRequest = side;
    this.tryClose();
  }

  /** Turns to a spread, opening the book first if need be. */
  goToSpread(spread: number): void {
    if (this.hand) return;
    this.target = Math.max(0, Math.min(this.ledger.leafCount, Math.round(spread)));
    if (this.phase === 'closed' || this.phase === 'closing') this.open();
    this.closeRequest = null;
    this.announceSpread();
  }

  /** Onward: opens the closed book, turns a leaf, and finally shuts it over the last page. */
  next(): void {
    if (this.phase === 'closed' || this.phase === 'closing') {
      if (this.side === 'front') this.open();
    } else if (this.target >= this.ledger.leafCount) this.close('back');
    else this.goToSpread(this.target + 1);
  }

  previous(): void {
    if (this.phase === 'closed' || this.phase === 'closing') {
      if (this.side === 'back') this.open();
    } else if (this.target <= 0) this.close('front');
    else this.goToSpread(this.target - 1);
  }

  /** Takes a cover in hand; see `CoverSwing.hold`. False if pages in the air prevent it. */
  holdCover(side: CoverSide, value: number): boolean {
    if (this.ledger.flights.length > 0 || this.hand) return false;
    const other = side === 'front' ? this.back : this.front;
    // It may have been told to shut without having stirred yet.
    if (other.value < 1 || other.target < 1) return false;
    this.closeRequest = null;
    if (!this.coverOf(side).held) {
      this.side = side;
      this.setPhase(this.coverOf(side).value < 0.5 ? 'opening' : 'closing');
    }
    this.coverOf(side).hold(value);
    return true;
  }

  releaseCover(): void {
    if (this.cover.held) this.cover.release();
    this.refreshPhase();
  }

  /**
   * Takes the top leaf of a stack in hand, or the airborne sheet nearest to it. It keeps counting
   * toward the stack it came from until `releaseLeaf`. A `tentative` hold, under a pointer that has
   * not been pressed, leaves the book settled until `confirmGrab`.
   */
  grabLeaf(from: Side, tentative = false): Flight | null {
    if (this.phase !== 'open' || this.hand) return null;
    const { ledger } = this;
    const to: Side = from === 'left' ? 'right' : 'left';
    const flight = ledger.launch(to);
    if (!flight) return null;
    ledger.redirect(flight, from);
    this.hand = flight;
    this.target = ledger.spread;
    this.closeRequest = null;
    if (!tentative) this.refreshSettled();
    return flight;
  }

  confirmGrab(): void {
    this.refreshSettled();
  }

  releaseLeaf(side: Side): void {
    if (!this.hand) return;
    const flight = this.hand;
    this.hand = null;
    this.redirect(flight, side);
  }

  /** A falling sheet has gone over to `side` of its own accord. */
  redirect(flight: Flight, side: Side): void {
    const chasing = this.target !== this.ledger.spread;
    this.ledger.redirect(flight, side);
    if (!chasing) this.target = this.ledger.spread;
    this.announceSpread();
  }

  land(flight: Flight, onSettle: (flight: Flight) => void): void {
    this.ledger.land(flight, onSettle);
    this.refreshSettled();
  }

  step(dt: number): void {
    this.front.step(dt);
    this.back.step(dt);
    this.refreshPhase();
    this.sinceLaunch += dt;
    if (this.closeRequest) this.tryClose();
    else this.launchTowardTarget();
  }

  private launchTowardTarget(): void {
    const { ledger } = this;
    const remaining = this.target - ledger.spread;
    if (remaining === 0 || this.hand || this.cover.held) return;
    if (this.sinceLaunch < TURN_INTERVAL || this.cover.value < OPEN_ENOUGH) return;
    const side: Side = remaining > 0 ? 'left' : 'right';
    const airborne = ledger.returnable(side);
    // A handful bigger than the distance left has to land before it can be taken apart.
    if (airborne && airborne.last - airborne.first + 1 > Math.abs(remaining)) return;
    if (!airborne && ledger.flights.length >= this.maxFlights) return;
    const flight = ledger.launch(side, riffleChunk(Math.abs(remaining)));
    if (!flight) return;
    this.sinceLaunch = 0;
    this.refreshSettled();
    this.listener.onLaunch(flight, Math.abs(remaining) > 1);
  }

  private tryClose(): void {
    const side = this.closeRequest;
    if (!side || this.hand || this.ledger.flights.length > 0) return;
    if (this.target !== this.ledger.spread) this.target = this.ledger.spread;
    this.closeRequest = null;
    this.side = side;
    this.cover.target = 0;
    this.refreshPhase();
    this.announceSpread();
  }

  private coverOf(side: CoverSide): CoverSwing {
    return side === 'front' ? this.front : this.back;
  }

  private refreshPhase(): void {
    const cover = this.cover;
    if (cover.held) return;
    if (cover.atRest) this.setPhase(cover.value === 1 ? 'open' : 'closed');
    else this.setPhase(cover.target === 1 ? 'opening' : 'closing');
  }

  private refreshSettled(): void {
    const settled = this.ledger.flights.length === 0;
    if (settled === this.settled) return;
    this.settled = settled;
    this.listener.onStateChange();
  }

  private setPhase(phase: BookPhase): void {
    if (phase === this.phase) return;
    this.phase = phase;
    this.listener.onStateChange();
  }

  private announceSpread(): void {
    if (this.target === this.announced) return;
    this.announced = this.target;
    this.listener.onSpreadChange();
  }
}
