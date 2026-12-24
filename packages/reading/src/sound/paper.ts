import type { Clips } from './recordings.ts';
import { detune } from './variety.ts';

/** Something of the book moving, as the ear at the desk has it. */
export interface Movement {
  kind: 'page' | 'cover';
  phase: 'lift' | 'move' | 'land';
  /** Speed of the free edge, cm/s. */
  speed: number;
  /** Where it is, from -1 (left fore edge) to 1 (right). */
  side: number;
  /** Heading for the gutter rather than away from it. */
  inward: boolean;
  /** The book is being shut rather than opened. */
  closing: boolean;
}

/** Edge speed at which a leaf is no longer being eased up but is on its way over, cm/s. */
const SWEEP_SPEED = 28;
/** Edge speed of a leaf turned briskly by hand, cm/s. */
const BRISK = 90;
/** Shortest time between two sounds of a kind, s. More than this and a riffle blurs. */
const SWEEP_GAP = 0.09;
const SETTLE_GAP = 0.05;

const LEVEL = {
  rustle: 0.11,
  sweep: 0.55,
  settle: 0.6,
  brush: 0.3,
  board: 0.75,
  shut: 0.9,
  slide: 0.34,
  rest: 0.3,
  land: 0.7,
};

/**
 * Paper and boards. A leaf under the hand rustles continuously, louder and brighter the faster it moves.
 * One that is let go or flicked over adds a recorded sweep, and another recording as it settles.
 */
export class PaperSounds {
  /** The recordings, once they have arrived; until then there is only the rustle. */
  clips: Clips<'book'> | undefined;
  readonly #rustle: { gain: GainNode; band: BiquadFilterNode; pan: StereoPannerNode };
  /** Sweeps die away if the leaf is caught in mid-air. */
  readonly #sweeps: GainNode;
  #aloft = 0;
  /** Leaves lifted that have yet to be sent over. */
  #waiting = 0;
  #fastest = 0;
  #side = 0;
  #lastSweep = -1;
  #lastSettle = -1;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly output: AudioNode,
  ) {
    const source = new AudioBufferSourceNode(context, { buffer: crumple(context), loop: true });
    const band = new BiquadFilterNode(context, { type: 'bandpass', frequency: 2000, Q: 0.35 });
    // Air and distance take the top off; without this it is nearer cellophane than laid paper.
    const soften = new BiquadFilterNode(context, { type: 'lowpass', frequency: 7500, Q: 0 });
    const gain = new GainNode(context, { gain: 0 });
    const pan = new StereoPannerNode(context);
    source.connect(band).connect(soften).connect(gain).connect(pan).connect(output);
    source.start();
    this.#rustle = { gain, band, pan };
    this.#sweeps = new GainNode(context, { gain: 0 });
    this.#sweeps.connect(output);
  }

  hear(movement: Movement): void {
    if (movement.kind === 'page') this.#hearPage(movement);
    else this.#hearCover(movement);
  }

  /** Call once a frame, after what moved in it has been heard. */
  frame(): void {
    const now = this.context.currentTime;
    const speed = this.#fastest;
    this.#fastest = 0;

    const level = Math.min(1.2, speed / BRISK);
    const { gain, band, pan } = this.#rustle;
    gain.gain.setTargetAtTime(LEVEL.rustle * level ** 0.9, now, level > 0.02 ? 0.03 : 0.07);
    band.frequency.setTargetAtTime(1500 + 1900 * level, now, 0.05);
    pan.pan.setTargetAtTime(place(this.#side), now, 0.05);
    this.#sweeps.gain.setTargetAtTime(
      LEVEL.sweep * Math.min(1, 1.3 * level),
      now,
      level > 0.2 ? 0.03 : 0.08,
    );
  }

  #hearPage({ phase, speed, side, inward }: Movement): void {
    const now = this.context.currentTime;
    if (phase === 'lift') {
      this.#aloft++;
      this.#waiting++;
    } else if (phase === 'land') {
      this.#aloft = Math.max(0, this.#aloft - 1);
      this.#waiting = Math.min(this.#waiting, this.#aloft);
    } else {
      if (speed > this.#fastest) {
        this.#fastest = speed;
        this.#side = side;
      }
      // With several in the air, the one just setting out is still near the edge it came from.
      const settingOut =
        this.#aloft > 1 ? inward && Math.abs(side) > 0.6 : inward || Math.abs(side) < 0.7;
      if (this.#waiting > 0 && speed > SWEEP_SPEED && settingOut) this.#sweep(side);
    }
  }

  #sweep(side: number): void {
    const now = this.context.currentTime;
    if (now - this.#lastSweep < SWEEP_GAP) return;
    this.#lastSweep = now;
    this.#waiting--;
    const pan = new StereoPannerNode(this.context, { pan: place(side) });
    // It crosses the book in about the time that the clip lasts.
    pan.pan.setTargetAtTime(place(-Math.sign(side) * 0.8), now + 0.1, 0.2);
    pan.connect(new GainNode(this.context, { gain: this.#share })).connect(this.#sweeps);
    this.clips?.play('sweep', pan, { rate: detune(this.#aloft > 1 ? 1.12 : 0.92, 1.2) });
  }

  /** A page touches down, with a force from 0 to 1. */
  settle(side: number, force: number): void {
    const now = this.context.currentTime;
    if (now - this.#lastSettle < SETTLE_GAP) return;
    this.#lastSettle = now;
    const level = LEVEL.settle * (0.08 + 0.92 * force ** 1.3) * this.#share;
    this.#strike('settle', side, level, detune(1, 1.5), 2200 * 6 ** force);
  }

  #hearCover({ phase, side, closing, speed }: Movement): void {
    if (phase === 'lift') {
      // A cover only ever moves once every page is down.
      this.#aloft = this.#waiting = 0;
      this.#strike('brush', side, LEVEL.brush, detune(0.75, 1), 4500);
    } else if (phase === 'land') {
      const kind = closing ? 'shut' : 'board';
      // The air beneath a board lets it down at much the same speed however it was swung.
      const level = LEVEL[kind] * Math.min(1, 0.7 + speed / 40);
      this.#strike(kind, side, level, detune(0.94, 0.8), closing ? 7000 : 3500);
    }
  }

  /** A closed book is drawn along a shelf, or comes to rest: against a bookcase, or on a desk. */
  handle(kind: 'slide' | 'rest' | 'land'): void {
    if (kind === 'slide') this.#strike('brush', 0, LEVEL.slide, detune(0.68, 1), 3200);
    else if (kind === 'rest') this.#strike('board', 0, LEVEL.rest, detune(0.8, 1), 900);
    else this.#strike('board', 0, LEVEL.land, detune(0.88, 0.8), 2600);
  }

  /** Keeps a crowd of leaves from being as many times louder than one. */
  get #share(): number {
    return 1 / Math.sqrt(Math.max(1, this.#aloft));
  }

  #strike(
    kind: 'settle' | 'brush' | 'board' | 'shut',
    side: number,
    level: number,
    rate: number,
    /** Softer blows are duller, Hz. */
    brightness: number,
  ): void {
    const soften = new BiquadFilterNode(this.context, { type: 'lowpass', frequency: brightness });
    soften
      .connect(new GainNode(this.context, { gain: level }))
      .connect(new StereoPannerNode(this.context, { pan: place(side) }))
      .connect(this.output);
    this.clips?.play(kind, soften, { rate });
  }
}

/** Never hard to one side: the book is an arm's length away, not in an ear. */
const place = (side: number) => Math.max(-1, Math.min(1, side)) * 0.45;

/**
 * Seven seconds of paper being worked: a faint hiss, and over it hundreds of tiny snaps a second whose
 * sizes are spread very unevenly, so that a few stand out. The snaps come in flurries.
 */
function crumple(context: BaseAudioContext): AudioBuffer {
  const { sampleRate } = context;
  const buffer = context.createBuffer(1, sampleRate * 7, sampleRate);
  const samples = buffer.getChannelData(0);
  const ring = Math.exp(-1 / (0.0011 * sampleRate));
  let flurry = 1;
  let goal = 1;
  let snap = 0;
  for (let i = 0; i < samples.length; i++) {
    if (i % Math.round(0.03 * sampleRate) === 0) goal = 3 * Math.random() ** 2;
    flurry += (goal - flurry) * 0.002;
    if (Math.random() < (350 * flurry) / sampleRate)
      snap = Math.min(6, snap + 0.18 / (Math.random() + 0.02) ** 0.8);
    snap *= ring;
    samples[i] = (Math.random() * 2 - 1) * (0.35 + 0.15 * flurry + snap);
  }
  return buffer;
}
