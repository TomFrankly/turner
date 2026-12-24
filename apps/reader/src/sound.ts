const MASTER_GAIN = 0.32;
/** Leaf-tip speed, cm/s, at which the rustle reaches full level. A brisk turn peaks near this. */
const LOUD_SPEED = 160;

/**
 * Paper and boards, synthesised. Moving paper is filtered noise with a grain of tiny crackles, its
 * loudness and brightness following the speed of the sheet; a landing is a short, dull pat of air.
 */
export class BookSounds {
  #context: AudioContext | undefined;
  #master: GainNode | undefined;
  #rustle: { gain: GainNode; band: BiquadFilterNode; pan: StereoPannerNode } | undefined;
  #noise: AudioBuffer | undefined;
  #on: boolean;

  constructor(on: boolean) {
    this.#on = on;
  }

  get on(): boolean {
    return this.#on;
  }

  set on(on: boolean) {
    this.#on = on;
    if (on) this.unlock();
    if (this.#context)
      this.#master?.gain.setTargetAtTime(on ? MASTER_GAIN : 0, this.#context.currentTime, 0.05);
  }

  /** Browsers only let sound begin in response to a gesture; call this from one. */
  unlock(): void {
    if (!this.#on) return;
    if (!this.#context) this.#build();
    if (this.#context?.state === 'suspended') void this.#context.resume();
  }

  suspend(): void {
    void this.#context?.suspend();
  }

  /** Call every frame. `speed` in cm/s; `side` from -1 (left) to 1 (right). */
  movePaper(speed: number, side: number): void {
    if (!this.#context || !this.#rustle) return;
    const now = this.#context.currentTime;
    const level = Math.min(1, speed / LOUD_SPEED);
    const { gain, band, pan } = this.#rustle;
    gain.gain.setTargetAtTime(0.55 * level ** 1.6, now, level > 0.02 ? 0.03 : 0.07);
    band.frequency.setTargetAtTime(1500 + 3200 * level, now, 0.05);
    pan.pan.setTargetAtTime(clampPan(side), now, 0.05);
  }

  /** A leaf comes to rest. `force` from 0 to 1. */
  landPaper(force: number, side: number): void {
    this.#burst({
      type: 'lowpass',
      from: 950,
      to: 260,
      q: 0.4,
      peak: 0.12 + 0.3 * force,
      attack: 0.012,
      decay: 0.09,
      side,
    });
    this.#burst({
      type: 'highpass',
      from: 3200,
      to: 5000,
      q: 0.3,
      peak: 0.05 * force,
      attack: 0.004,
      decay: 0.05,
      side,
    });
  }

  /** The cloth hinge brushing as a board begins to move. */
  moveCover(side: number): void {
    this.#burst({
      type: 'bandpass',
      from: 420,
      to: 1300,
      q: 0.6,
      peak: 0.16,
      attack: 0.18,
      decay: 0.3,
      side,
    });
  }

  /** A board meets the desk, or the pages. */
  landCover(side: number): void {
    this.#burst({
      type: 'lowpass',
      from: 210,
      to: 70,
      q: 1.1,
      peak: 1.5,
      attack: 0.006,
      decay: 0.09,
      side,
    });
    this.#burst({
      type: 'bandpass',
      from: 900,
      to: 500,
      q: 0.7,
      peak: 0.12,
      attack: 0.004,
      decay: 0.05,
      side,
    });
  }

  #build(): void {
    if (typeof AudioContext === 'undefined') return;
    const context = new AudioContext();
    const master = new GainNode(context, { gain: MASTER_GAIN });
    master.connect(context.destination);
    this.#context = context;
    this.#master = master;
    this.#noise = paperNoise(context);

    const source = new AudioBufferSourceNode(context, { buffer: this.#noise, loop: true });
    const band = new BiquadFilterNode(context, { type: 'bandpass', frequency: 2000, Q: 0.45 });
    const soften = new BiquadFilterNode(context, { type: 'lowpass', frequency: 7500 });
    const gain = new GainNode(context, { gain: 0 });
    const pan = new StereoPannerNode(context);
    source.connect(band).connect(soften).connect(gain).connect(pan).connect(master);
    source.start();
    this.#rustle = { gain, band, pan };
  }

  #burst(shape: {
    type: BiquadFilterType;
    from: number;
    to: number;
    q: number;
    peak: number;
    attack: number;
    decay: number;
    side: number;
  }): void {
    const context = this.#context;
    if (!context || !this.#master || !this.#noise || !this.#on || context.state !== 'running')
      return;
    const start = context.currentTime;
    const end = start + shape.attack + shape.decay * 6;
    const source = new AudioBufferSourceNode(context, { buffer: this.#noise });
    const filter = new BiquadFilterNode(context, {
      type: shape.type,
      frequency: shape.from,
      Q: shape.q,
    });
    filter.frequency.exponentialRampToValueAtTime(shape.to, start + shape.attack + shape.decay);
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(
      shape.peak * (0.85 + 0.3 * Math.random()),
      start + shape.attack,
    );
    gain.gain.setTargetAtTime(0, start + shape.attack, shape.decay);
    const pan = new StereoPannerNode(context, { pan: clampPan(shape.side) });
    source.connect(filter).connect(gain).connect(pan).connect(this.#master);
    source.start(start, Math.random() * (this.#noise.duration - 1));
    source.stop(end);
  }
}

/** Never hard to one side: the book is an arm's length away, not in an ear. */
const clampPan = (side: number) => Math.max(-1, Math.min(1, side)) * 0.45;

/** Four seconds of noise whose level flutters, strewn with the clicks of fibres giving way. */
function paperNoise(context: AudioContext): AudioBuffer {
  const { sampleRate } = context;
  const buffer = context.createBuffer(1, sampleRate * 4, sampleRate);
  const samples = buffer.getChannelData(0);
  let flutter = 1;
  let target = 1;
  let click = 0;
  for (let i = 0; i < samples.length; i++) {
    if (i % 480 === 0) target = 0.45 + 0.75 * Math.random();
    flutter += (target - flutter) * 0.004;
    if (Math.random() < 90 / sampleRate) click = 0.8 * Math.random() ** 2;
    click *= 0.985;
    samples[i] = (Math.random() * 2 - 1) * (0.3 * flutter + click);
  }
  return buffer;
}
