import { bulk, Rush, type Leap } from './jump.ts';
import type table from './clips.json';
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
export type FurnitureSound =
  | 'pull'
  | 'stop'
  | 'push'
  | 'shut'
  | 'folder'
  | 'riffle'
  /** A folder goes down among the others, and stands. */
  | 'folder-home'
  /** A notebook is drawn out of a pile and laid on top of it. */
  | 'shuffle';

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

type Struck = Exclude<FurnitureSound, 'folder-home' | 'shuffle'>;

/** Recording, loudness, rate and brightness, Hz. */
const FURNITURE = {
  pull: ['brush', 0.42, 0.45, 1100],
  stop: ['board', 0.4, 0.5, 520],
  push: ['brush', 0.36, 0.5, 1000],
  shut: ['shut', 0.6, 0.5, 480],
  folder: ['brush', 0.2, 1.05, 4200],
  riffle: ['settle', 0.24, 0.85, 3000],
} as const satisfies Record<Struck, readonly [string, number, number, number]>;

/**
 * The chain of a lamp to the left: when the hand draws it and when it is let go, s after the click. The switch
 * clacks some 0.12 s into the second, just as the chain is back up; see `CLACK` in `BankersLamp`.
 */
const CHAIN = { draw: 0.03, release: 0.2, level: 0.24, brightness: 7000, side: -0.7 };

/** A folder on its way down, and its foot on the floor of the drawer. It takes `seconds` if nobody says how long. */
const HOMING = { seconds: 0.36, slide: 0.3, foot: 0.15 };
/** A cover drawn out from under others, and back over them: from when, as shares of the whole move, and how loud. */
const SHUFFLING = { seconds: 0.46, back: 0.6, out: 0.17, over: 0.12 };
/** Moves within this time, s, count as one going through of the pile, each quieter than the one before. */
const PASS = 1.5;
const SHUFFLE_GAP = 0.125;

/** Loudness of paper by its speed, from 0 to 1. A leaf eased over by hand is all but silent. */
export const rustling = (speed: number) => Math.min(1, speed / BRISK) ** 1.6;

/** How loud a landing is after `earlier` others in quick succession, or 0 if it is not to be heard. */
export const crowded = (earlier: number, sinceLast: number) =>
  sinceLast < SETTLE_GAP * (1 + earlier) ** 1.5 ? 0 : 1 / (1 + earlier);

/** The same for covers in a pile, `earlier` of which have moved within `PASS`. */
export const passing = (earlier: number, sinceLast: number) =>
  sinceLast < SHUFFLE_GAP ? 0 : 1 / (1 + 0.5 * earlier);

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
  #shuffled: number[] = [];
  /** The cover that moves now. */
  #cover: GainNode | undefined;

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

  /**
   * Recordings of paper and board, slowed and muffled, make a drawer on its runners.
   *
   * @param seconds how long the movement takes, for a folder or a notebook
   */
  furniture(kind: FurnitureSound, strength: number, seconds?: number): void {
    if (kind === 'folder-home') return this.#home(strength, seconds);
    if (kind === 'shuffle') return this.#shuffle(strength, seconds);
    const [clip, level, rate, lowpass] = FURNITURE[kind];
    this.#strike(clip, 0, level * (0.4 + 0.6 * strength), detune(rate, 1), lowpass);
  }

  #home(strength: number, seconds = HOMING.seconds): void {
    const now = this.context.currentTime;
    const level = (0.5 + strength) * detune(1, 1.5);
    const down = new GainNode(this.context, { gain: level * HOMING.slide });
    down.connect(this.#output);
    // It is let down, not dropped: quicker at first, slowing to its foot.
    down.gain.setValueAtTime(level * HOMING.slide, now + 0.45 * seconds);
    down.gain.linearRampToValueAtTime(0, now + 1.1 * seconds);
    this.#strike('file', 0, 1, detune(0.95, 1.5), 4200, now, down);
    // The recording comes to its blow after 8 ms.
    const foot = Math.max(now, now + seconds - 0.008);
    this.#strike('filed', 0, level * HOMING.foot, detune(0.85, 1.5), 1300, foot);
  }

  #shuffle(strength: number, seconds = SHUFFLING.seconds): void {
    const now = this.context.currentTime;
    this.#shuffled = this.#shuffled.filter((at) => now - at < PASS);
    const share = passing(this.#shuffled.length, now - (this.#shuffled.at(-1) ?? -1));
    if (share === 0) return;
    this.#shuffled.push(now);
    this.#cover?.gain.setTargetAtTime(0, now, 0.025);
    const gain = (0.6 + strength) * share * detune(1, 2);
    const cover = new GainNode(this.context, { gain });
    cover.connect(this.#output);
    this.#cover = cover;
    const { back, out, over } = SHUFFLING;
    this.#strike('cover', 0, out, detune(1, 2), 5200, now, cover);
    this.#strike('cover', 0, over, detune(0.86, 2), 3600, now + back * seconds, cover);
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
    kind: keyof (typeof table)['book'],
    side: number,
    level: number,
    rate: number,
    /** Softer blows are duller, Hz. */
    brightness: number,
    at?: number,
    to: AudioNode = this.#output,
  ): void {
    const soften = new BiquadFilterNode(this.context, {
      type: 'lowpass',
      frequency: brightness,
      Q: 0,
    });
    soften
      .connect(new GainNode(this.context, { gain: level }))
      .connect(new StereoPannerNode(this.context, { pan: place(side) }))
      .connect(to);
    this.clips?.play(kind, soften, { at, rate });
  }
}

/** Never hard to one side: the book is an arm's length away, not in an ear. */
const place = (side: number) => Math.max(-1, Math.min(1, side)) * 0.45;
