/** Cleans recordings of paper and rooms, by reshaping their short-time spectrum. Used when cutting them. */

export interface Care {
  /** Average magnitude of the hiss and rumble by themselves, from `noiseOf` with the same `size`. */
  noise?: Float64Array;
  /** Most that noise is turned down, dB. Taking out all of it leaves a watery residue. */
  reduction?: number;
  /**
   * The tone to bring the recording to: level of each third of an octave by frequency, as [Hz, dB] pairs.
   * Only the differences between them count.
   */
  tone?: readonly (readonly [hz: number, dB: number])[];
  /** Most that the tone is raised and lowered to get there, dB. */
  boost?: number;
  cut?: number;
  /** Samples per spectrum, a power of two. Shorter keeps blows crisp; longer tells hiss from birdsong. */
  size?: number;
}

/** How far a narrow ring may stand above its surroundings, dB, and how much of the excess is kept. */
const RING = 4;
const RING_KEPT = 0.35;
/** How far the top may flare above its usual balance with the middle, dB, and how much is kept. */
const FLARE = 2;
const FLARE_KEPT = 0.35;

/**
 * Time in which noise closes in again behind a sound, s, at the shortest spectra; longer ones, for beds,
 * take more, since quick changes to a steady hiss are heard as bubbling.
 */
const LINGER = 0.05;

const dB = (ratio: number) => 20 * Math.log10(ratio + 1e-12);
const fromDB = (level: number) => 10 ** (level / 20);

/** Average magnitude spectrum of a stretch in which nothing happens. */
export function noiseOf(channels: readonly Float32Array[], size = 1024): Float64Array {
  const total = new Float64Array(size / 2 + 1);
  let count = 0;
  for (const channel of channels) {
    for (const frame of spectra(channel, size)) {
      for (let k = 0; k < total.length; k++) total[k]! += Math.hypot(frame.re[k]!, frame.im[k]!);
      count++;
    }
  }
  return total.map((sum) => sum / count);
}

/** The steady part of a recording in which something is always happening: what is there even at its quietest. */
export function floorOf(channels: readonly Float32Array[], size: number): Float64Array {
  const frames = channels.flatMap((channel) =>
    spectra(channel, size).map(({ re, im }) => re.map((x, k) => Math.hypot(x, im[k]!))),
  );
  return Float64Array.from({ length: size / 2 + 1 }, (_, k) => {
    const levels = Float64Array.from(frames, (frame) => frame[k]!).sort();
    // The median of a steady hiss; whatever comes and goes hardly moves the lower half.
    return levels[Math.floor(levels.length * 0.4)]!;
  });
}

/** Turns down noise, rings and flares of the top end, and evens the tone. Both ears are treated alike. */
export function restore(
  channels: readonly Float32Array[],
  rate: number,
  { noise, reduction = 14, tone, boost = 7, cut = 24, size = 1024 }: Care,
): Float32Array[] {
  const hop = size / 4;
  const bins = size / 2 + 1;
  const hz = (k: number) => (k * rate) / size;
  const frames = channels.map((channel) => spectra(channel, size));
  const count = frames[0]!.length;

  const magnitudes = Array.from({ length: count }, (_, i) =>
    Float64Array.from({ length: bins }, (_, k) =>
      Math.sqrt(
        frames.reduce((sum, own) => sum + own[i]!.re[k]! ** 2 + own[i]!.im[k]! ** 2, 0) /
          frames.length,
      ),
    ),
  );

  const flares = magnitudes.map(
    (m) => dB(bandLevel(m, hz, 3000, 11000)) - dB(bandLevel(m, hz, 400, 2500)),
  );
  const usualFlare = flares.toSorted((a, b) => a - b)[count >> 1]!;

  const floor = fromDB(-reduction);
  let held = new Float64Array(bins).fill(noise ? floor : 1);
  const gains = magnitudes.map((m, i) => {
    let gain = new Float64Array(bins).fill(1);
    if (noise) {
      // Averaged over neighbours, or single bins of hiss would flicker through as chirps.
      const near = smooth(m, 0.06, 2);
      gain = gain.map((_, k) =>
        Math.max(floor, Math.sqrt(Math.max(0, 1 - 2.2 * (noise[k]! / (near[k]! + 1e-12)) ** 2))),
      );
      const release = Math.exp(-hop / (LINGER * (size / 1024) ** 2 * rate));
      gain = gain.map((g, k) => Math.max(g, floor + (held[k]! - floor) * release));
      held = gain;
    }
    const narrow = smooth(m, 0.04, 1);
    const broad = smooth(m, 0.45, 4);
    const flare = Math.max(0, flares[i]! - usualFlare - FLARE) * (1 - FLARE_KEPT);
    return gain.map((g, k) => {
      const ring = Math.max(0, dB(narrow[k]! / (broad[k]! + 1e-12)) - RING) * (1 - RING_KEPT);
      const top = Math.min(1, Math.max(0, Math.log2(hz(k) / 1800)));
      return g * fromDB(-ring - flare * top);
    });
  });

  if (tone) {
    const curve = toneCurve(magnitudes, gains, hz, tone, boost, cut);
    for (const gain of gains) for (let k = 0; k < bins; k++) gain[k]! *= curve[k]!;
  }

  return frames.map((own, c) => {
    for (const [i, { re, im }] of own.entries())
      for (let k = 0; k < bins; k++) {
        re[k]! *= gains[i]![k]!;
        im[k]! *= gains[i]![k]!;
      }
    return overlap(own, size, channels[c]!.length);
  });
}

/**
 * Takes the edge off blows: where the sound leaps above what surrounds it, part of the leap is held back,
 * from a little before it comes.
 */
export function soften(samples: Float32Array, rate: number, leap = 8, kept = 0.45): Float32Array {
  const step = Math.round(rate * 0.001);
  const levels = Array.from({ length: Math.ceil(samples.length / step) }, (_, i) => {
    const part = samples.subarray(i * step, (i + 1) * step);
    return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
  });
  const held = levels.map((level, i) => {
    const around = levels.slice(Math.max(0, i - 30), i + 31);
    const usual = Math.sqrt(around.reduce((sum, x) => sum + x * x, 0) / around.length);
    return Math.max(0, dB(level / (usual + 1e-9)) - leap) * (1 - kept);
  });
  const eased = held.map((_, i) => {
    let most = 0;
    for (let j = -3; j <= 3; j++) most = Math.max(most, (held[i + j] ?? 0) * (1 - Math.abs(j) / 4));
    return fromDB(-most);
  });
  return samples.map((x, i) => {
    const at = i / step - 0.5;
    const j = Math.max(0, Math.floor(at));
    const a = eased[j]!;
    return x * (a + ((eased[j + 1] ?? a) - a) * Math.min(1, Math.max(0, at - j)));
  });
}

function toneCurve(
  magnitudes: Float64Array[],
  gains: Float64Array[],
  hz: (k: number) => number,
  tone: NonNullable<Care['tone']>,
  boost: number,
  cut: number,
): Float64Array {
  const mean = magnitudes[0]!.map((_, k) =>
    Math.sqrt(
      magnitudes.reduce((sum, m, i) => sum + (m[k]! * gains[i]![k]!) ** 2, 0) / magnitudes.length,
    ),
  );
  const centres: number[] = [];
  for (let f = 100; f < 17000; f *= 2 ** (1 / 3)) centres.push(f);
  const wanted = (f: number) => interpolate(tone, f);
  const off = centres.map((f) => wanted(f) - dB(bandLevel(mean, hz, f / 1.122, f * 1.122)));
  const middle = off.filter((_, i) => centres[i]! > 300 && centres[i]! < 3000);
  const reference = middle.reduce((sum, x) => sum + x, 0) / middle.length;
  const pairs = centres.map(
    (f, i) => [f, Math.min(boost, Math.max(-cut, off[i]! - reference))] as const,
  );
  return mean.map((_, k) => fromDB(interpolate(pairs, hz(k))));
}

/** Straight lines between points, over the logarithm of frequency. */
function interpolate(points: readonly (readonly [number, number])[], hz: number): number {
  const next = points.findIndex(([f]) => f > hz);
  if (next === 0) return points[0]![1];
  if (next < 0) return points.at(-1)![1];
  const [f0, a] = points[next - 1]!;
  const [f1, b] = points[next]!;
  return a + ((b - a) * Math.log(hz / f0)) / Math.log(f1 / f0);
}

/** Energy between two frequencies, as a magnitude; at least one bin. */
function bandLevel(m: Float64Array, hz: (k: number) => number, from: number, to: number): number {
  const width = hz(1);
  const first = Math.max(1, Math.round(from / width));
  const last = Math.min(m.length - 1, Math.max(first, Math.round(to / width) - 1));
  let sum = 0;
  for (let k = first; k <= last; k++) sum += m[k]! ** 2;
  // Low thirds of an octave are narrower than a bin.
  return Math.sqrt((sum * (to - from)) / ((last - first + 1) * width));
}

/** Running average over a stretch that grows with frequency: `spread` of it each way, or `least` bins. */
function smooth(m: Float64Array, spread: number, least: number): Float64Array {
  const sums = new Float64Array(m.length + 1);
  for (let k = 0; k < m.length; k++) sums[k + 1] = sums[k]! + m[k]! ** 2;
  return m.map((_, k) => {
    const reach = Math.max(least, Math.round(k * spread));
    const from = Math.max(0, k - reach);
    const to = Math.min(m.length, k + reach + 1);
    return Math.sqrt((sums[to]! - sums[from]!) / (to - from));
  });
}

interface Spectrum {
  re: Float64Array;
  im: Float64Array;
}

const hann = (size: number) =>
  Float64Array.from({ length: size }, (_, i) => Math.sin((Math.PI * i) / size) ** 2);

function spectra(samples: Float32Array, size: number): Spectrum[] {
  const window = hann(size);
  const hop = size / 4;
  const frames: Spectrum[] = [];
  for (let at = hop - size; at < samples.length; at += hop) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = (samples[at + i] ?? 0) * window[i]!;
    transform(re, im);
    frames.push({ re: re.slice(0, size / 2 + 1), im: im.slice(0, size / 2 + 1) });
  }
  return frames;
}

/** The inverse of `spectra`. */
function overlap(frames: readonly Spectrum[], size: number, length: number): Float32Array {
  const window = hann(size);
  const hop = size / 4;
  const out = new Float32Array(length);
  for (const [n, frame] of frames.entries()) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let k = 0; k <= size / 2; k++) {
      // Conjugated, so that the forward transform serves as the inverse.
      re[k] = frame.re[k]!;
      im[k] = -frame.im[k]!;
      if (k > 0 && k < size / 2) {
        re[size - k] = frame.re[k]!;
        im[size - k] = frame.im[k]!;
      }
    }
    transform(re, im);
    const at = hop - size + n * hop;
    for (let i = Math.max(0, -at); i < size && at + i < length; i++)
      // Squared Hann windows a quarter apart add up to 3/2.
      out[at + i]! += (re[i]! * window[i]!) / size / 1.5;
  }
  return out;
}

/** Radix-2 Fourier transform in place. */
function transform(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let length = 2; length <= n; length <<= 1) {
    const half = length / 2;
    for (let k = 0; k < half; k++) {
      const angle = (-2 * Math.PI * k) / length;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      for (let i = k; i < n; i += length) {
        const j = i + half;
        const x = re[j]! * c - im[j]! * s;
        const y = re[j]! * s + im[j]! * c;
        re[j] = re[i]! - x;
        im[j] = im[i]! - y;
        re[i]! += x;
        im[i]! += y;
      }
    }
  }
}
