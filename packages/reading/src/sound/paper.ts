import { bulk, Rush, type Leap } from './jump.ts';
import type { Clips } from './recordings.ts';
import { shape, SOFTNESS, TONES, type Tone } from './softness.ts';
import { detune } from './variety.ts';

/** Something of the book moving, as the ear at the desk has it. */
export interface Movement {
  kind: 'page' | 'cover';
  phase: 'lift' | 'move' | 'land';
  /** Speed of the free edge, cm/s. */
  speed: number;
  /** Where it is, from -1 (left fore edge) to 1 (right). */
  side: number;
  /** The book is being shut rather than opened. */
  closing: boolean;
  /** Part of a jump, which has a sound of its own. */
  jumping: boolean;
}

/** What is to be heard of a filing cabinet: a drawer on its runners and against its stops, cards and papers. */
export type FurnitureSound = 'pull' | 'stop' | 'push' | 'shut' | 'folder' | 'riffle';

/** Edge speed of a leaf turned briskly by hand, cm/s. */
const BRISK = 85;
/** Paper that has been still for this long, s, begins somewhere else in the recording. */
const PAUSE = 0.5;
/** Time over which landings count as a crowd, s, and how long after one the next is heard, alone. */
const CROWD = 1.1;
const SETTLE_GAP = 0.12;

const LEVEL = {
  rustle: 0.48,
  rush: 0.4,
  settle: 0.5,
  brush: 0.3,
  board: 0.75,
  shut: 0.9,
  slide: 0.34,
  rest: 0.3,
  land: 0.7,
  thump: 0.42,
};

/** Recording, loudness, rate and brightness, Hz. */
const FURNITURE = {
  pull: ['brush', 0.42, 0.45, 1100],
  stop: ['board', 0.4, 0.5, 520],
  push: ['brush', 0.36, 0.5, 1000],
  shut: ['shut', 0.6, 0.5, 480],
  folder: ['brush', 0.2, 1.05, 4200],
  riffle: ['settle', 0.24, 0.85, 3000],
} as const satisfies Record<FurnitureSound, readonly [string, number, number, number]>;

/**
 * The chain of a lamp to the left: when the hand draws it and when it is let go, s after the click. The switch
 * clacks some 0.12 s into the second, just as the chain is back up; see `CLACK` in `BankersLamp`.
 */
const CHAIN = { draw: 0.03, release: 0.2, level: 0.24, brightness: 7000, side: -0.7 };

/** Loudness of paper by its speed, from 0 to 1. A leaf eased over by hand is all but silent. */
export const rustling = (speed: number) => Math.min(1, speed / BRISK) ** 1.6;

/** How loud a landing is after `earlier` others in quick succession, or 0 if it is not to be heard. */
export const crowded = (earlier: number, sinceLast: number) =>
  sinceLast < SETTLE_GAP * (1 + earlier) ** 1.5 ? 0 : 1 / (1 + earlier);

/**
 * Paper and boards. A moving leaf is heard through one long recording of paper on the move, louder and
 * brighter the faster it goes, so that a turn sounds for as long as it takes and falls silent if the leaf
 * is caught. Other recordings mark where it comes to rest. A jump is one gesture; see `Rush`.
 */
export class PaperSounds {
  /** The recordings, once they have arrived; there is nothing to hear before. */
  clips: Clips<'book'> | undefined;
  readonly #output: AudioNode;
  readonly #rustle: { gain: GainNode; lowpass: BiquadFilterNode; pan: StereoPannerNode };
  readonly #rush: Rush;
  #voice: AudioBufferSourceNode | undefined;
  /** This turn's own loudness, a little different from the last one's. */
  #touch = 1;
  #lastMoved = 0;
  #fastest = 0;
  #side = 0;
  #settled: number[] = [];

  constructor(
    private readonly context: BaseAudioContext,
    output: AudioNode,
    tone: Tone = TONES[SOFTNESS],
  ) {
    this.#output = shape(context, output, tone);
    const lowpass = new BiquadFilterNode(context, { type: 'lowpass', frequency: 1500, Q: 0 });
    const gain = new GainNode(context, { gain: 0 });
    const pan = new StereoPannerNode(context);
    lowpass.connect(gain).connect(pan).connect(this.#output);
    this.#rustle = { gain, lowpass, pan };
    this.#rush = new Rush(context, this.#output, LEVEL.rush);
  }

  hear({ kind, phase, speed, side, closing, jumping }: Movement): void {
    if (kind === 'cover') this.#hearCover(phase, side, closing, speed);
    else if (phase === 'lift' && !jumping) this.#vary();
    else if (phase === 'move') {
      if (jumping) this.#side = side;
      else if (speed > this.#fastest) {
        this.#fastest = speed;
        this.#side = side;
      }
    }
  }

  leap(leap: Leap): void {
    const size = bulk(leap.leaves);
    if (leap.phase === 'begin') {
      // The hand closing on the leaves. One already full of them only changes its mind.
      if (!this.#rush.begin(leap))
        this.#strike('brush', this.#side, 0.2 + 0.1 * size, detune(0.9, 1), 1300);
    } else if (leap.phase === 'land') {
      this.#rush.land();
      const weight = 0.55 + 0.45 * leap.strength;
      if (leap.block > 0)
        this.#strike(
          'shut',
          this.#side,
          LEVEL.thump * weight * (0.5 + 0.5 * size),
          detune(0.85 - 0.12 * size, 0.8),
          620,
        );
      else this.settle(this.#side, 0.4 * weight);
    } else {
      this.#rush.end();
      if (leap.phase === 'end' && leap.block > 0)
        this.#strike('settle', this.#side, LEVEL.settle * 0.2, detune(1, 1.5), 3000);
    }
  }

  /** Call once a frame, after what moved in it has been heard. */
  frame(): void {
    const now = this.context.currentTime;
    const speed = this.#fastest;
    this.#fastest = 0;
    this.#rush.frame(this.clips, place(this.#side));

    const level = rustling(speed);
    if (level > 0.003) {
      if (!this.#voice) this.#vary();
      this.#voice ??= this.clips?.goRound('rustle', this.#rustle.lowpass, detune(0.95, 1.5));
      this.#lastMoved = now;
    } else if (this.#voice && now - this.#lastMoved > PAUSE) {
      this.#voice.stop();
      this.#voice = undefined;
    }
    const { gain, lowpass, pan } = this.#rustle;
    const swelling = level > gain.gain.value / LEVEL.rustle;
    gain.gain.setTargetAtTime(LEVEL.rustle * this.#touch * level, now, swelling ? 0.06 : 0.09);
    lowpass.frequency.setTargetAtTime(2600 + 7400 * Math.min(1, speed / BRISK), now, 0.06);
    pan.pan.setTargetAtTime(place(this.#side), now, 0.06);
  }

  /** A page touches down, with a force from 0 to 1. */
  settle(side: number, force: number): void {
    const now = this.context.currentTime;
    this.#settled = this.#settled.filter((at) => now - at < CROWD);
    const share = crowded(this.#settled.length, now - (this.#settled.at(-1) ?? -1));
    if (share === 0) return;
    this.#settled.push(now);
    const level = LEVEL.settle * (0.1 + 0.9 * force ** 1.2) * share * detune(1, 3);
    this.#strike('settle', side, level, detune(0.95, 1.8), 2800 * 3 ** force);
  }

  /** A closed book is drawn along a shelf, or comes to rest: against a bookcase, or on a desk. */
  handle(kind: 'slide' | 'rest' | 'land'): void {
    if (kind === 'slide') this.#strike('brush', 0, LEVEL.slide, detune(0.68, 1), 3200);
    else if (kind === 'rest') this.#strike('board', 0, LEVEL.rest, detune(0.8, 1), 900);
    else this.#strike('board', 0, LEVEL.land, detune(0.88, 0.8), 2600);
  }

  /** Recordings of paper and board, slowed and muffled, make a drawer on its runners. */
  furniture(kind: FurnitureSound, strength: number): void {
    const [clip, level, rate, lowpass] = FURNITURE[kind];
    this.#strike(clip, 0, level * (0.4 + 0.6 * strength), detune(rate, 1), lowpass);
  }

  /** The chain of a lamp is pulled. Its switch gives a little lower, and later, on the way to off. */
  lamp(on: boolean): void {
    const { draw, release, level, brightness, side } = CHAIN;
    const now = this.context.currentTime;
    const rate = detune(on ? 1 : 0.92, 0.4);
    this.#strike('draw', side, 0.7 * level, rate, brightness, now + draw);
    this.#strike('release', side, level, rate, brightness, now + release + (on ? 0 : 0.02));
  }

  /** No two leaves are turned quite alike. */
  #vary(): void {
    this.#touch = detune(1, 2);
    this.#voice?.playbackRate.setTargetAtTime(detune(0.95, 1.5), this.context.currentTime, 0.1);
  }

  #hearCover(phase: Movement['phase'], side: number, closing: boolean, speed: number): void {
    if (phase === 'lift') this.#strike('brush', side, LEVEL.brush, detune(0.75, 1), 4500);
    else if (phase === 'land') {
      const kind = closing ? 'shut' : 'board';
      // The air beneath a board lets it down at much the same speed however it was swung.
      const level = LEVEL[kind] * Math.min(1, 0.7 + speed / 40);
      this.#strike(kind, side, level, detune(0.94, 0.8), closing ? 7000 : 3500);
    }
  }

  #strike(
    kind: 'settle' | 'brush' | 'board' | 'shut' | 'draw' | 'release',
    side: number,
    level: number,
    rate: number,
    /** Softer blows are duller, Hz. */
    brightness: number,
    at?: number,
  ): void {
    const soften = new BiquadFilterNode(this.context, {
      type: 'lowpass',
      frequency: brightness,
      Q: 0,
    });
    soften
      .connect(new GainNode(this.context, { gain: level }))
      .connect(new StereoPannerNode(this.context, { pan: place(side) }))
      .connect(this.#output);
    this.clips?.play(kind, soften, { at, rate });
  }
}

/** Never hard to one side: the book is an arm's length away, not in an ear. */
const place = (side: number) => Math.max(-1, Math.min(1, side)) * 0.45;
