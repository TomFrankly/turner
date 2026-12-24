import type { Clips } from './recordings.ts';
import { detune } from './variety.ts';

/** Many leaves going over in one gesture; the parts of a `BookJump` that can be heard. */
export interface Leap {
  phase: 'begin' | 'land' | 'end' | 'cancel';
  /** Leaves it crosses, and those of them that go over as one thick block. */
  leaves: number;
  block: number;
  /** At `begin`, seconds until the block lands. */
  landing: number;
  /** At `land`, how hard, from 0 to 1. */
  strength: number;
}

/** Leaves beyond which a jump sounds no bigger. */
const MOST = 200;
/** Share of the rush that is left once the block is down and only loose leaves follow. */
const TRAILING = 0.14;

/** A jump whose end was not heard, as when the sound was off for a moment, is over this long after landing, s. */
const OVERDUE = 3;

/** From 0, for two leaves, to 1 for a couple of hundred. */
export const bulk = (leaves: number) =>
  Math.min(1, Math.log(Math.max(2, leaves) / 2) / Math.log(MOST / 2));

/**
 * Loudness of the rush, from 0 to 1, at `progress` from the start of a jump (0) to the landing of its
 * block (1). `carried` is the loudness it takes over from a jump it replaces.
 */
export function swell(progress: number, carried = 0): number {
  const rise = Math.sin(Math.PI * Math.min(1, progress) ** 0.85) ** 1.3;
  const own = progress < 0.5 ? rise : Math.max(rise, 2 * TRAILING * Math.min(0.5, progress - 0.5));
  return Math.max(own, carried * Math.max(0, 1 - progress / 0.45));
}

/**
 * The rush of a block of leaves: one voice of moving paper, slowed until it is broad and low, fluttering
 * a little. It swells and thins with the jump, and bends to a new one without beginning again.
 */
export class Rush {
  readonly #gain: GainNode;
  readonly #flutter: { rates: OscillatorNode[]; depth: GainNode };
  readonly #lowpass: BiquadFilterNode;
  readonly #pan: StereoPannerNode;
  #voice: AudioBufferSourceNode | undefined;
  #jump: { start: number; landing: number; size: number; carried: number } | undefined;
  #down = false;
  #loudness = 0;
  #silentSince = 0;

  constructor(
    private readonly context: BaseAudioContext,
    output: AudioNode,
    private readonly level: number,
  ) {
    this.#lowpass = new BiquadFilterNode(context, { type: 'lowpass', frequency: 600, Q: 0 });
    const tremor = new GainNode(context, { gain: 1 });
    this.#gain = new GainNode(context, { gain: 0 });
    this.#pan = new StereoPannerNode(context);
    this.#lowpass.connect(tremor).connect(this.#gain).connect(this.#pan).connect(output);
    // Two beats that never fall into step: leaves let go unevenly.
    const depth = new GainNode(context, { gain: 0 });
    depth.connect(tremor.gain);
    const rates = [8.3, 13.7].map((frequency) => {
      const beat = new OscillatorNode(context, { frequency });
      beat.connect(depth);
      beat.start();
      return beat;
    });
    this.#flutter = { rates, depth };
  }

  get active(): boolean {
    return this.#jump !== undefined;
  }

  /** True if the rush was already under way and only turns to the new jump. */
  begin({ leaves, landing }: Leap): boolean {
    const running = this.#loudness > 0.05;
    this.#jump = {
      start: this.context.currentTime,
      landing: Math.max(0.2, landing),
      size: bulk(leaves),
      carried: this.#loudness,
    };
    this.#down = false;
    return running;
  }

  land(): void {
    this.#down = true;
  }

  end(): void {
    this.#jump = undefined;
  }

  /** Call once a frame, with where the leaves are, from -1 to 1. */
  frame(clips: Clips<'book'> | undefined, side: number): void {
    const now = this.context.currentTime;
    if (this.#jump && now - this.#jump.start > this.#jump.landing + OVERDUE) this.end();
    const jump = this.#jump;
    if (!jump) {
      this.#loudness = 0;
      this.#gain.gain.setTargetAtTime(0, now, 0.09);
      if (this.#voice && now - this.#silentSince > 0.8) {
        this.#voice.stop();
        this.#voice = undefined;
      }
      return;
    }
    this.#silentSince = now;
    this.#voice ??= clips?.goRound('rustle', this.#lowpass, detune(0.66 - 0.1 * jump.size, 0.7));

    // A block that comes down late is waited for; one that has landed leaves only the loose leaves.
    const progress = Math.min(0.92, (now - jump.start) / jump.landing);
    const loudness = this.#down ? TRAILING : swell(progress, jump.carried);
    this.#loudness = loudness;
    this.#gain.gain.setTargetAtTime(this.level * (0.6 + 0.4 * jump.size) * loudness, now, 0.05);
    this.#lowpass.frequency.setTargetAtTime(1000 + (3600 - 900 * jump.size) * loudness, now, 0.06);
    this.#pan.pan.setTargetAtTime(side, now, 0.08);
    this.#flutter.depth.gain.setTargetAtTime(0.1 + 0.08 * jump.size, now, 0.1);
    for (const [i, beat] of this.#flutter.rates.entries())
      beat.frequency.setTargetAtTime([8.3, 13.7][i]! * (0.7 + 0.5 * loudness), now, 0.1);
  }
}
