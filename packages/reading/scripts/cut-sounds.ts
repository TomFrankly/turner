/**
 * Cuts the bundled sounds from their source recordings, listed in docs/CREDITS.md, cleans each of them,
 * and writes the table of where each one lies. Needs ffmpeg. The recordings are read from a folder, named
 * by Freesound number, in any format:
 *
 *   npx tsx packages/reading/scripts/cut-sounds.ts path/to/recordings
 *
 * This makes them clean and alike. How soft they are when heard is set in src/sound/softness.ts.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { floorOf, noiseOf, restore, soften, type Care } from './restore.ts';

const RATE = 44100;
/** Silence between clips, s. Longer than an MP3 decoder's delay, which some players leave in. */
const GAP = 0.08;
/** Heard before and after a cut while it is cleaned, s, and then thrown away. */
const MARGIN = 0.15;

/** Where each recording has nothing but its own hiss and rumble, s. */
const QUIET: Record<number, readonly [number, number]> = {
  164806: [22.5, 24.7],
  211192: [5.8, 6.4],
  250017: [10.05, 10.55],
  271459: [3.95, 4.7],
  387929: [4.3, 4.9],
  453793: [1.3, 1.7],
  462428: [1.6, 2.2],
  487850: [0.93, 0.99],
  487852: [1.42, 1.49],
  842492: [5.6, 5.9],
};

type Tone = NonNullable<Care['tone']>;
/** A sheet of thick laid paper, heard from a chair: full in the middle, gently falling from 2 kHz up. */
const LAID: Tone = [
  [100, -16],
  [160, -8],
  [250, -2],
  [400, 0],
  [1200, 0],
  [2000, -1],
  [3150, -3],
  [5000, -7],
  [8000, -13],
  [12500, -22],
  [16000, -30],
];
/** The same coming to rest on others, with the give of the stack beneath it. */
const RESTING: Tone = [[100, -5], [160, 0], [400, 1], [800, 0], ...LAID.slice(4)];
/** Boards and cloth. */
const BOUND: Tone = [
  [60, -4],
  [100, 0],
  [250, 0],
  [600, -3],
  [1200, -7],
  [2500, -13],
  [5000, -21],
  [10000, -33],
  [16000, -44],
];
/** Small brass, as near as the lamp on the desk: the beads and the switch without the glare of a microphone. */
const BRASS: Tone = [
  [100, -16],
  [250, -7],
  [500, -2],
  [1000, 0],
  [2500, 0],
  [4000, -1],
  [6300, -5],
  [10000, -13],
  [16000, -26],
];
/** Stiff covers and folders, drawn over one another: a breath, with nothing of the grain to scratch. */
const CARD: Tone = [
  [100, -16],
  [200, -6],
  [400, 0],
  [1200, 0],
  [2500, -4],
  [5000, -12],
  [8000, -19],
  [12500, -29],
  [16000, -38],
];

interface Cut {
  /** Freesound number. */
  from: number;
  start: number;
  end: number;
  /** Begin at the blow itself, wherever in the window it falls. */
  onset?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  highpass?: number;
  tone?: Tone;
}

/** No tags of any kind in the output. */
const bare = [
  ...['-map_metadata', '-1', '-id3v2_version', '0'],
  ...['-fflags', '+bitexact', '-flags:a', '+bitexact'],
];
/** Loudest 50 ms of each clip, dBFS RMS, before the mix sets its level. */
const LOUDEST = -20;
/** Peaks are bent, not clipped, above this. */
const CEILING = 0.5;

/** Leaves on their way over. Joined end to end, they make one long passage of paper on the move. */
const PASSAGES: readonly (readonly [from: number, start: number, end: number])[] = [
  [164806, 0.68, 0.98],
  [271459, 1.2, 1.85],
  [250017, 12.55, 13.3],
  [164806, 2.24, 2.4],
  [271459, 9.8, 10.4],
  [164806, 5.62, 5.92],
  [250017, 8.78, 9.32],
  [271459, 26.7, 27.12],
  [164806, 9.16, 9.42],
  [164806, 10.88, 11.12],
  [271459, 30.0, 30.6],
  [164806, 17.85, 18.15],
  [250017, 110.45, 111.0],
  [164806, 18.76, 19.02],
  [271459, 5.5, 5.8],
  [250017, 129.95, 130.5],
  [271459, 12.25, 12.85],
  [164806, 3.95, 4.18],
  [271459, 20.4, 21.0],
  [164806, 20.65, 20.95],
];
/** Overlap between passages, s. */
const JOIN = 0.09;

const settles: readonly (readonly [number, number])[] = [
  [1.0, 1.2],
  [2.62, 2.84],
  [4.33, 4.56],
  [5.98, 6.18],
  [7.75, 7.95],
  [9.46, 9.7],
  [11.25, 11.4],
  [12.8, 13.0],
  [17.22, 17.42],
  [19.14, 19.34],
];

const sheets: Record<string, { bitrate: string; clips: Record<string, Cut[]> }> = {
  book: {
    bitrate: '96k',
    clips: {
      settle: settles.map(([start, end]) => ({
        from: 164806,
        start,
        end,
        onset: true,
        fadeIn: 0.012,
        fadeOut: 0.11,
        tone: RESTING,
      })),
      brush: [
        { from: 250017, start: 12.3, end: 12.95, fadeIn: 0.12, fadeOut: 0.3, tone: LAID },
        { from: 250017, start: 11.35, end: 11.95, fadeIn: 0.12, fadeOut: 0.25, tone: LAID },
        { from: 250017, start: 8.7, end: 9.3, fadeIn: 0.15, fadeOut: 0.3, tone: LAID },
      ],
      board: (
        [
          [250017, 3.74, 4.05],
          [250017, 5.9, 6.15],
          [387929, 1.52, 1.88],
        ] as const
      ).map(([from, start, end]) => blow(from, start, end)),
      shut: (
        [
          [250017, 120.86, 121.2],
          [250017, 126.78, 127.02],
          [164806, 21.57, 21.95],
          [164806, 25.56, 25.95],
        ] as const
      ).map(([from, start, end]) => blow(from, start, end)),
      // Three pulls at the chain of a lamp: down, with the beads running, and back, with the clack of the switch.
      draw: ([8.76, 14.2, 15.69] as const).map((start) => pull(start, 0.2)),
      release: ([9.06, 14.52, 16.03] as const).map((start) => pull(start, 0.33)),
      cover: [1.8, 2.43, 4.32, 7.92, 12.42, 14.46, 30.76, 32.12].map((start) =>
        slide(842492, start, 0.18),
      ),
      file: [slide(487850, 0.05, 0.45), slide(487852, 0.35, 0.45)],
      filed: [5.36, 12.92, 14.08].map((start) => ({
        ...{ from: 462428, start, end: start + 0.24, onset: true, highpass: 60 },
        ...{ fadeIn: 0.01, fadeOut: 0.17, tone: BOUND },
      })),
    },
  },
  clock: {
    bitrate: '64k',
    // Even swings tick and odd ones tock.
    clips: Object.fromEntries(
      ['tick', 'tock'].map((name, odd) => [
        name,
        Array.from({ length: 6 }, (_, i) => {
          const start = 5.45 + odd + 2 * i;
          const end = start + 0.4;
          return { from: 211192, start, end, fadeIn: 0.02, fadeOut: 0.2, highpass: 200 };
        }),
      ]),
    ),
  },
};

function blow(from: number, start: number, end: number): Cut {
  return {
    ...{ from, start, end, onset: true, highpass: 45 },
    ...{ fadeIn: 0.006, fadeOut: 0.6 * (end - start), tone: BOUND },
  };
}

function pull(start: number, seconds: number): Cut {
  return {
    ...{ from: 453793, start, end: start + seconds, highpass: 150 },
    ...{ fadeIn: 0.003, fadeOut: 0.6 * seconds, tone: BRASS },
  };
}

function slide(from: number, start: number, seconds: number): Cut {
  const fade = { fadeIn: 0.3 * seconds, fadeOut: 0.5 * seconds };
  return { from, start, end: start + seconds, ...fade, highpass: 120, tone: CARD };
}

interface Bed {
  from: number;
  start: number;
  seconds: number;
  /** Decibels by which what is always there is turned down. */
  reduction: number;
  /** Above which leap, dB, single snaps are held back. */
  leap?: number;
  filters: string;
  channels: 1 | 2;
  rate: number;
  bitrate: string;
}

/** Longer recordings, played as they are. Everything outdoors has a pane of glass in front of it. */
const beds: Record<string, Bed> = {
  garden: {
    ...{ from: 204711, start: 86, seconds: 60, channels: 2, rate: 24000, bitrate: '56k' },
    // Mostly the breeze is taken out, which leaves the birds.
    reduction: 8,
    filters: 'highpass=f=500,highpass=f=900:p=1,lowpass=f=5500',
  },
  carriage: {
    ...{ from: 631829, start: 0.3, seconds: 21.6, channels: 1, rate: 24000, bitrate: '40k' },
    reduction: 10,
    leap: 9,
    filters: 'highpass=f=120,lowpass=f=2500,afade=t=in:d=2,afade=t=out:st=18.6:d=3',
  },
  hearth: {
    ...{ from: 414482, start: 28, seconds: 40, channels: 2, rate: 32000, bitrate: '64k' },
    reduction: 6,
    leap: 8,
    // The roar of the draught would only blur the page sounds.
    filters: 'highpass=f=110,highpass=f=110,lowpass=f=8000',
  },
  embers: {
    ...{ from: 532191, start: 39.2, seconds: 21.3, channels: 2, rate: 32000, bitrate: '64k' },
    reduction: 10,
    leap: 6,
    // Sparks are kept to a tick: a sudden crack makes a reader look up.
    filters:
      'highpass=f=250,acompressor=threshold=-32dB:ratio=8:attack=0.1:release=40:knee=6,' +
      'highshelf=f=3000:g=-5,lowpass=f=7000',
  },
};
/** Loudness that every bed is brought to, LUFS. */
const BED_LOUDNESS = -34;
/** Samples per spectrum in which a bed is cleaned: long, since nothing in one is sudden. */
const BED_SIZE = 2048;

const recordings = process.argv[2];
if (!recordings) throw new Error('Usage: cut-sounds.ts <folder of recordings>');
const files = new Map(
  (await readdir(recordings)).map((name) => [Number(parse(name).name), join(recordings, name)]),
);
const output = join(import.meta.dirname, '../assets/sound');
await mkdir(output, { recursive: true });
const hiss = new Map<number, Float64Array>();

const table: Record<string, Record<string, [start: number, seconds: number][]>> = {};
for (const [sheet, { bitrate, clips }] of Object.entries(sheets)) {
  const silence = new Float32Array(Math.round(GAP * RATE));
  const parts: Float32Array[] = [silence];
  let at = silence.length;
  const add = (clip: Float32Array, seconds = clip.length / RATE): [number, number] => {
    const place: [number, number] = [round(at / RATE), round(seconds)];
    parts.push(clip, silence);
    at += clip.length + silence.length;
    return place;
  };
  table[sheet] = {};
  if (sheet === 'book') {
    const passage = even(
      lap(PASSAGES.map(([from, start, end]) => take({ from, start, end, tone: LAID }, true))),
    );
    // The beginning again after the end, so that it may be played round and round.
    const spare = passage.subarray(0, Math.round(0.1 * RATE));
    table[sheet].rustle = [add(Float32Array.from([...passage, ...spare]), passage.length / RATE)];
  }
  for (const [name, cuts] of Object.entries(clips))
    table[sheet][name] = cuts.map((cut) => add(take(cut)));
  encode(`${sheet}.mp3`, [concatenate(parts)], RATE, [], ['-b:a', bitrate]);
}
await writeFile(
  join(import.meta.dirname, '../src/sound/clips.json'),
  `${JSON.stringify(table)
    .replaceAll(/("\w+":)/g, '\n$1 ')
    .replaceAll('],[', '], [')}\n`,
);

for (const [name, bed] of Object.entries(beds)) {
  const raw = decode(bed.from, bed.start, bed.start + bed.seconds, bed.channels);
  const noise = floorOf(raw, BED_SIZE);
  const clean = restore(raw, RATE, { noise, reduction: bed.reduction, size: BED_SIZE }).map(
    (channel) => (bed.leap ? soften(channel, RATE, bed.leap) : channel),
  );
  const gain = BED_LOUDNESS - loudness(clean, bed.filters);
  encode(
    `${name}.mp3`,
    clean,
    RATE,
    ['-af', `${bed.filters},volume=${gain.toFixed(2)}dB`],
    ['-ar', String(bed.rate), '-b:a', bed.bitrate],
  );
}

/** One clip, cleaned, brought to the common tone and loudness, with soft ends unless it is to be `open`. */
function take(cut: Cut, open = false): Float32Array {
  const lead = Math.min(MARGIN, cut.start);
  const raw = decode(cut.from, cut.start - lead, cut.end + MARGIN, 1, cut.highpass ?? 90);
  if (!hiss.has(cut.from)) {
    const [from, to] = QUIET[cut.from]!;
    hiss.set(cut.from, noiseOf(decode(cut.from, from, to, 1, cut.highpass ?? 90)));
  }
  const [clean] = restore(raw, RATE, { noise: hiss.get(cut.from)!, tone: cut.tone });
  let clip = soften(clean!, RATE).slice(
    Math.round(lead * RATE),
    Math.round((lead + cut.end - cut.start) * RATE),
  );
  if (cut.onset) {
    const peak = clip.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    const start = clip.findIndex((sample) => Math.abs(sample) > 0.3 * peak);
    clip = clip.subarray(Math.max(0, start - Math.round(0.008 * RATE)));
  }
  const gain = 10 ** (LOUDEST / 20) / loudest(clip, open);
  if (open) return clip.map((sample) => bend(sample * gain));
  const fadeIn = (cut.fadeIn ?? 0.004) * RATE;
  const fadeOut = (cut.fadeOut ?? 0.05) * RATE;
  return clip.map((sample, i) => {
    const ramp = Math.min(1, i / fadeIn, (clip.length - 1 - i) / fadeOut);
    return bend(sample * gain) * Math.sin((ramp * Math.PI) / 2) ** 2;
  });
}

/** Level of the loudest 50 ms, or of the whole of a passage that is to run on evenly into the next. */
function loudest(clip: Float32Array, whole: boolean): number {
  const window = whole ? clip.length : Math.min(clip.length, Math.round(0.05 * RATE));
  let most = 0;
  for (let i = 0; i + window <= clip.length; i += window >> 2) {
    let sum = 0;
    for (let j = i; j < i + window; j++) sum += clip[j]! ** 2;
    most = Math.max(most, sum / window);
  }
  return Math.sqrt(most);
}

/** Lays passages end over beginning, the last over the first as well, at equal power. */
function lap(passages: Float32Array[]): Float32Array {
  const shared = Math.round(JOIN * RATE);
  const total = passages.reduce((sum, passage) => sum + passage.length - shared, 0);
  const whole = new Float32Array(total);
  let at = 0;
  for (const passage of passages) {
    for (let i = 0; i < passage.length; i++) {
      const ramp = Math.min(1, i / shared, (passage.length - i) / shared);
      whole[(at + i) % total]! += passage[i]! * Math.sin((ramp * Math.PI) / 2);
    }
    at += passage.length - shared;
  }
  return whole;
}

/** Brings a passage that goes round nearer to one level throughout, so that no part of it stands out. */
function even(passage: Float32Array): Float32Array {
  const step = Math.round(0.01 * RATE);
  const count = Math.ceil(passage.length / step);
  const energy = Array.from({ length: count }, (_, i) =>
    passage.subarray(i * step, (i + 1) * step).reduce((sum, x) => sum + x * x, 0),
  );
  const around = energy.map((_, i) => {
    let sum = 0;
    for (let j = -6; j <= 6; j++) sum += energy[(i + j + count) % count]!;
    return Math.sqrt(sum / (13 * step));
  });
  const goal = 10 ** (LOUDEST / 20);
  const gains = around.map((level) => Math.min(4, (goal / (level + 1e-6)) ** 0.7));
  return passage.map((sample, i) => {
    const at = i / step - 0.5;
    const from = Math.floor(at);
    const a = gains[(from + count) % count]!;
    const b = gains[(from + 1) % count]!;
    return bend(sample * (a + (b - a) * (at - from)));
  });
}

function bend(sample: number): number {
  const size = Math.abs(sample);
  const knee = CEILING / 2;
  if (size <= knee) return sample;
  return Math.sign(sample) * (knee + knee * Math.tanh((size - knee) / knee));
}

function decode(
  id: number,
  from: number,
  to: number,
  channels: 1 | 2,
  highpass = 40,
): Float32Array[] {
  const file = files.get(id);
  if (!file) throw new Error(`No recording ${id} in ${recordings}`);
  const raw = ffmpeg([
    ...['-ss', String(from), '-t', String(to - from), '-i', file],
    ...['-af', `highpass=f=${highpass}`],
    ...['-ac', String(channels), '-ar', String(RATE), '-f', 'f32le', '-'],
  ]);
  const samples = new Float32Array(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
  );
  return Array.from({ length: channels }, (_, c) =>
    Float32Array.from({ length: samples.length / channels }, (_, i) => samples[i * channels + c]!),
  );
}

/** Integrated loudness, LUFS, by EBU R 128. */
function loudness(channels: Float32Array[], filters: string): number {
  const report = execFileSync(
    'sh',
    [
      ...['-c', '"$@" 2>&1', 'sh', 'ffmpeg', '-nostats', ...rawInput(channels, RATE)],
      ...['-af', `${filters},ebur128`, '-f', 'null', '-'],
    ],
    { input: interleave(channels), encoding: 'utf8', maxBuffer: 1 << 26 },
  );
  return Number(/Integrated loudness:\s+I:\s+(-?[\d.]+)/.exec(report)![1]);
}

function encode(
  name: string,
  channels: Float32Array[],
  rate: number,
  filters: string[],
  format: string[],
): void {
  ffmpeg(
    [...rawInput(channels, rate), ...filters, ...format, ...bare, join(output, name)],
    interleave(channels),
  );
}

function rawInput(channels: Float32Array[], rate: number): string[] {
  return ['-f', 'f32le', '-ar', String(rate), '-ac', String(channels.length), '-i', '-'];
}

function interleave(channels: Float32Array[]): Buffer {
  const all = new Float32Array(channels[0]!.length * channels.length);
  for (const [c, channel] of channels.entries())
    for (let i = 0; i < channel.length; i++) all[i * channels.length + c] = channel[i]!;
  return Buffer.from(all.buffer);
}

function concatenate(parts: Float32Array[]): Float32Array {
  const whole = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

function ffmpeg(args: string[], input?: Buffer): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { input, maxBuffer: 1 << 28 });
}

function round(seconds: number): number {
  return Math.round(seconds * 1e4) / 1e4;
}
