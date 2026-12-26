import type { Mood } from '@turner/scene';
import { Clips, type RecordingName } from './recordings.ts';
import { between, wander, type Excerpt } from './variety.ts';

/** Time constant with which one time of day gives way to the other, s; about as long as the light takes. */
const DUSK = 0.9;
/** Seconds of sound arranged in advance, so that a busy main thread is never heard. */
const AHEAD = 5;

const LEVEL = { air: 0.02, clock: 0.09, garden: 0.2, carriage: 0.1, hearth: 0.12, embers: 0.13 };
/** The recordings that each time of day needs. */
const HOURS = {
  afternoon: ['garden', 'carriage'],
  evening: ['hearth', 'embers'],
} as const satisfies Record<Mood, readonly RecordingName[]>;

interface Layer {
  /** Arranges everything that begins before `until`, in context time. */
  arrange(until: number): void;
}

/**
 * The room around the desk. By day a garden and, once in a while, a carriage beyond the window; by night a
 * low fire. A clock at all hours. Nothing repeats on a fixed period but the clock.
 */
export class Room {
  readonly #output: GainNode;
  readonly #hours: Record<Mood, { gain: GainNode; layers: Layer[] | undefined }>;
  readonly #air: Air;
  #clock: Clock | undefined;
  #mood: Mood;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly context: BaseAudioContext,
    output: AudioNode,
    mood: Mood,
    private readonly recordings: {
      load(name: RecordingName): Promise<AudioBuffer>;
      forget(name: RecordingName): void;
    },
  ) {
    this.#mood = mood;
    this.#output = new GainNode(context, { gain: 0 });
    this.#output.connect(output);
    this.#output.gain.setTargetAtTime(1, context.currentTime, 0.8);
    const hour = (its: Mood) => {
      const gain = new GainNode(context, { gain: its === mood ? 1 : 0 });
      gain.connect(this.#output);
      return { gain, layers: undefined };
    };
    this.#hours = { afternoon: hour('afternoon'), evening: hour('evening') };
    this.#air = new Air(context, this.#output, mood);
  }

  /** Begins, and goes on until closed. What cannot be fetched is left out. */
  async open(): Promise<void> {
    this.#timer = setInterval(() => this.arrange(this.context.currentTime + AHEAD), 1000);
    await Promise.all([
      this.recordings.load('clock').then(
        (buffer) => (this.#clock = new Clock(this.context, this.#output, buffer)),
        () => {},
      ),
      this.#furnish(this.#mood),
    ]);
    this.arrange(this.context.currentTime + AHEAD);
  }

  close(): void {
    clearInterval(this.#timer);
    this.#output.gain.setTargetAtTime(0, this.context.currentTime, 0.25);
    this.#clear(this.#mood);
    setTimeout(() => {
      this.#output.disconnect();
      this.#air.stop();
    }, 2500);
  }

  setMood(mood: Mood): void {
    if (mood === this.#mood) return;
    this.#clear(this.#mood);
    this.#mood = mood;
    const now = this.context.currentTime;
    for (const [hour, { gain }] of Object.entries(this.#hours))
      gain.gain.setTargetAtTime(hour === mood ? 1 : 0, now, DUSK);
    this.#air.setMood(mood);
    void this.#furnish(mood).then(() => this.arrange(this.context.currentTime + AHEAD));
  }

  /** The hour that has passed is left to run out; its last sounds are faded long before they end. */
  arrange(until: number): void {
    this.#clock?.arrange(until);
    for (const layer of this.#hours[this.#mood].layers ?? []) layer.arrange(until);
  }

  /** Gives back the memory of an hour's recordings, when what has been arranged of them is over. */
  #clear(mood: Mood): void {
    this.#hours[mood].layers = undefined;
    for (const name of HOURS[mood]) this.recordings.forget(name);
  }

  async #furnish(mood: Mood): Promise<void> {
    const hour = this.#hours[mood];
    if (hour.layers) return;
    const layers: Layer[] = (hour.layers = []);
    const { context } = this;
    await Promise.all(
      HOURS[mood].map(async (name) => {
        const buffer = await this.recordings.load(name).catch(() => undefined);
        // It may have been let go of in the meantime.
        if (!buffer || hour.layers !== layers) return;
        const to = new GainNode(context, { gain: LEVEL[name] });
        to.connect(hour.gain);
        layers.push(
          name === 'carriage' ? new Passing(context, to, buffer) : new Bed(context, to, buffer),
        );
      }),
    );
  }
}

/** Overlap between two excerpts, s. */
const OVERLAP = 3;
/** Equal power: two unlike sounds crossing keep the same loudness throughout. */
const RISE = Float32Array.from({ length: 65 }, (_, i) => Math.sin(((i / 64) * Math.PI) / 2));
const FALL = RISE.toReversed();

/** An endless background made of overlapping excerpts of one recording, in no order. */
class Bed implements Layer {
  #next = 0;
  #excerpt: Excerpt | undefined;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly output: AudioNode,
    private readonly buffer: AudioBuffer,
  ) {}

  arrange(until: number): void {
    this.#next = Math.max(this.#next, this.context.currentTime + 0.05);
    while (this.#next < until) {
      this.#excerpt = wander(this.buffer.duration, this.#excerpt);
      const { offset, seconds } = this.#excerpt;
      const start = this.#next;
      const gain = new GainNode(this.context, { gain: 0 });
      gain.gain.setValueCurveAtTime(RISE, start, OVERLAP);
      this.#next = start + seconds - OVERLAP;
      gain.gain.setValueCurveAtTime(FALL, this.#next, OVERLAP);
      const source = new AudioBufferSourceNode(this.context, { buffer: this.buffer });
      source.connect(gain).connect(this.output);
      source.start(start, offset, seconds);
    }
  }
}

/** Something that goes by in the street, seldom. */
class Passing implements Layer {
  #next: number;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly output: AudioNode,
    private readonly buffer: AudioBuffer,
  ) {
    this.#next = context.currentTime + between(25, 90);
  }

  arrange(until: number): void {
    if (this.#next >= until) return;
    const start = Math.max(this.#next, this.context.currentTime + 0.05);
    const end = start + this.buffer.duration;
    const from = Math.random() < 0.5 ? -0.6 : 0.6;
    const pan = new StereoPannerNode(this.context);
    pan.pan.setValueAtTime(from, start).linearRampToValueAtTime(-from, end);
    // Farther off some times than others; distance takes the edge off as well as the level.
    const nearness = between(0.45, 1);
    const distance = new BiquadFilterNode(this.context, {
      type: 'lowpass',
      frequency: 500 + 900 * nearness,
      Q: 0.3,
    });
    const source = new AudioBufferSourceNode(this.context, {
      buffer: this.buffer,
      playbackRate: between(0.92, 1.05),
    });
    source
      .connect(distance)
      .connect(new GainNode(this.context, { gain: nearness }))
      .connect(pan)
      .connect(this.output);
    source.start(start);
    this.#next = end + between(120, 360);
  }
}

/** A clock across the room, beating seconds. */
class Clock implements Layer {
  readonly #clips: Clips<'clock'>;
  readonly #to: AudioNode;
  #next: number;
  #swing = 0;

  constructor(
    private readonly context: BaseAudioContext,
    output: AudioNode,
    buffer: AudioBuffer,
  ) {
    this.#clips = new Clips(context, 'clock', buffer);
    this.#next = context.currentTime + 0.3;
    this.#to = new BiquadFilterNode(context, { type: 'lowpass', frequency: 3800, Q: 0.3 });
    this.#to
      .connect(new GainNode(context, { gain: LEVEL.clock }))
      .connect(new StereoPannerNode(context, { pan: 0.5 }))
      .connect(output);
  }

  arrange(until: number): void {
    // Beats missed are missed; the pendulum has kept swinging.
    const missed = Math.ceil(this.context.currentTime - this.#next);
    if (missed > 0) {
      this.#next += missed;
      this.#swing += missed;
    }
    for (; this.#next < until; this.#next++)
      this.#clips.play(this.#swing++ % 2 ? 'tock' : 'tick', this.#to, { at: this.#next });
  }
}

/** The sound of nothing in particular: air in a closed room, rising and falling over many seconds. */
class Air {
  readonly #sources: AudioScheduledSourceNode[];
  readonly #tone: BiquadFilterNode;

  constructor(
    private readonly context: BaseAudioContext,
    output: AudioNode,
    mood: Mood,
  ) {
    const noise = context.createBuffer(2, context.sampleRate * 9, context.sampleRate);
    for (const channel of [0, 1]) {
      const samples = noise.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
    this.#tone = new BiquadFilterNode(context, { type: 'lowpass', frequency: TONE[mood], Q: 0 });
    const level = new GainNode(context, { gain: LEVEL.air });
    source
      .connect(new BiquadFilterNode(context, { type: 'highpass', frequency: 90, Q: 0 }))
      .connect(this.#tone)
      .connect(level)
      .connect(output);
    // Two slow swells whose periods, 31 s and 13 s, take minutes to come round together.
    const swells = [1 / 31, 1 / 13].map((frequency) => {
      const swell = new OscillatorNode(context, { frequency });
      swell.connect(new GainNode(context, { gain: LEVEL.air * 0.3 })).connect(level.gain);
      return swell;
    });
    this.#sources = [source, ...swells];
    for (const each of this.#sources) each.start();
  }

  setMood(mood: Mood): void {
    this.#tone.frequency.setTargetAtTime(TONE[mood], this.context.currentTime, DUSK);
  }

  stop(): void {
    for (const each of this.#sources) each.stop();
  }
}

/** Upper edge of the air, Hz: the night outside is stiller. */
const TONE: Record<Mood, number> = { afternoon: 480, evening: 300 };
