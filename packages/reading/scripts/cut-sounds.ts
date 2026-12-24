/**
 * Cuts the bundled sounds from their source recordings, listed in docs/CREDITS.md, and writes the table
 * of where each one lies. Needs ffmpeg. The recordings are read from a folder, named by Freesound number:
 *
 *   npx tsx packages/reading/scripts/cut-sounds.ts path/to/recordings
 */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RATE = 44100;
/** Silence between clips, s. Longer than an MP3 decoder's delay, which some players leave in. */
const GAP = 0.08;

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
  lowpass?: number;
}

/** No tags of any kind in the output. */
const bare = [
  '-map_metadata',
  '-1',
  '-id3v2_version',
  '0',
  '-fflags',
  '+bitexact',
  '-flags:a',
  '+bitexact',
];
/** Loudest 50 ms of each clip, dBFS RMS, before the mix sets its level. */
const LOUDEST = -20;
/** Peaks are bent, not clipped, above this. */
const CEILING = 0.5;

const sheets: Record<string, { bitrate: string; clips: Record<string, Cut[]> }> = {
  book: {
    bitrate: '96k',
    clips: {
      sweep: (
        [
          [0.62, 1.0],
          [2.2, 2.58],
          [3.88, 4.3],
          [5.57, 5.97],
          [7.36, 7.74],
          [9.12, 9.45],
          [10.82, 11.2],
          [12.35, 12.76],
          [17.8, 18.2],
          [18.72, 19.08],
        ] as const
      ).map(([start, end]) => ({ from: 164806, start, end, fadeIn: 0.05, fadeOut: 0.05 })),
      settle: (
        [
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
        ] as const
      ).map(([start, end]) => ({ from: 164806, start, end, onset: true, fadeOut: 0.09 })),
      brush: [
        { from: 250017, start: 12.3, end: 12.95, fadeIn: 0.12, fadeOut: 0.3 },
        { from: 250017, start: 11.35, end: 11.95, fadeIn: 0.12, fadeOut: 0.25 },
        { from: 250017, start: 8.7, end: 9.3, fadeIn: 0.15, fadeOut: 0.3 },
      ],
      board: [
        { from: 250017, start: 3.74, end: 4.05, onset: true, fadeOut: 0.18, highpass: 45 },
        { from: 250017, start: 5.9, end: 6.15, onset: true, fadeOut: 0.12, highpass: 45 },
        {
          from: 387929,
          start: 1.52,
          end: 1.88,
          onset: true,
          fadeOut: 0.2,
          highpass: 45,
          lowpass: 3500,
        },
      ],
      shut: [
        { from: 250017, start: 120.86, end: 121.2, onset: true, fadeOut: 0.18, highpass: 45 },
        { from: 250017, start: 126.78, end: 127.02, onset: true, fadeOut: 0.12, highpass: 45 },
        { from: 164806, start: 21.57, end: 21.95, onset: true, fadeOut: 0.2, highpass: 45 },
        { from: 164806, start: 25.56, end: 25.95, onset: true, fadeOut: 0.2, highpass: 45 },
      ],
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
          return {
            from: 211192,
            start,
            end: start + 0.4,
            fadeIn: 0.02,
            fadeOut: 0.2,
            highpass: 200,
          };
        }),
      ]),
    ),
  },
};

/** Longer recordings, played as they are. Everything outdoors has a pane of glass in front of it. */
const beds: Record<
  string,
  { from: number; start: number; seconds: number; filters: string; encode: string[] }
> = {
  garden: {
    from: 204711,
    start: 86,
    seconds: 60,
    // Mostly the breeze is taken out, which leaves the birds.
    filters: 'highpass=f=200,highpass=f=600:p=1,lowpass=f=6500',
    encode: ['-ar', '24000', '-b:a', '56k'],
  },
  carriage: {
    from: 631829,
    start: 0.3,
    seconds: 21.6,
    filters: 'highpass=f=120,lowpass=f=2500,afade=t=in:d=2,afade=t=out:st=18.6:d=3',
    encode: ['-ac', '1', '-ar', '24000', '-b:a', '40k'],
  },
  hearth: {
    from: 414482,
    start: 28,
    seconds: 40,
    // The roar of the draught would only blur the page sounds.
    filters: 'highpass=f=110,highpass=f=110',
    encode: ['-ar', '32000', '-b:a', '64k'],
  },
  embers: {
    from: 532191,
    start: 39.2,
    seconds: 21.3,
    // Sparks are kept to a tick: a sudden crack makes a reader look up.
    filters:
      'highpass=f=250,acompressor=threshold=-32dB:ratio=8:attack=0.1:release=40:knee=6,lowpass=f=7500',
    encode: ['-ar', '32000', '-b:a', '64k'],
  },
};
/** Loudness that every bed is brought to, LUFS. */
const BED_LOUDNESS = -34;

const recordings = process.argv[2];
if (!recordings) throw new Error('Usage: cut-sounds.ts <folder of recordings>');
const source = (id: number) => join(recordings, `${id}.mp3`);
const output = join(import.meta.dirname, '../assets/sound');
await mkdir(output, { recursive: true });

const table: Record<string, Record<string, [start: number, seconds: number][]>> = {};
for (const [sheet, { bitrate, clips }] of Object.entries(sheets)) {
  const parts: Float32Array[] = [new Float32Array(GAP * RATE)];
  let at = parts[0]!.length;
  table[sheet] = {};
  for (const [name, cuts] of Object.entries(clips)) {
    table[sheet][name] = cuts.map((cut) => {
      const clip = take(cut);
      const place: [number, number] = [round(at / RATE), round(clip.length / RATE)];
      parts.push(clip, new Float32Array(GAP * RATE));
      at += clip.length + Math.floor(GAP * RATE);
      return place;
    });
  }
  const samples = Buffer.concat(
    parts.map((part) => Buffer.from(part.buffer, part.byteOffset, part.byteLength)),
  );
  ffmpeg(
    [
      '-f',
      'f32le',
      '-ar',
      String(RATE),
      '-ac',
      '1',
      '-i',
      '-',
      '-b:a',
      bitrate,
      ...bare,
      join(output, `${sheet}.mp3`),
    ],
    samples,
  );
}
await writeFile(
  join(import.meta.dirname, '../src/sound/clips.json'),
  `${JSON.stringify(table)
    .replaceAll(/("\w+":)/g, '\n$1 ')
    .replaceAll('],[', '], [')}\n`,
);

for (const [name, { from, start, seconds, filters, encode }] of Object.entries(beds)) {
  const input = ['-ss', String(start), '-t', String(seconds), '-i', source(from)];
  const gain = BED_LOUDNESS - loudness(input, filters);
  ffmpeg([
    ...input,
    '-af',
    `${filters},volume=${gain.toFixed(2)}dB`,
    ...encode,
    ...bare,
    join(output, `${name}.mp3`),
  ]);
}

function take(cut: Cut): Float32Array {
  const filters = [`highpass=f=${cut.highpass ?? 120}`];
  if (cut.lowpass) filters.push(`lowpass=f=${cut.lowpass}`);
  // Filters need a moment to settle; it is cut off again below.
  const lead = Math.min(0.2, cut.start);
  const raw = ffmpeg([
    '-ss',
    String(cut.start - lead),
    '-t',
    String(cut.end - cut.start + lead),
    '-i',
    source(cut.from),
    '-af',
    filters.join(','),
    '-ac',
    '1',
    '-ar',
    String(RATE),
    '-f',
    'f32le',
    '-',
  ]);
  let clip = new Float32Array(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
  ).subarray(Math.round(lead * RATE));
  if (cut.onset) {
    const peak = clip.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    const blow = clip.findIndex((sample) => Math.abs(sample) > 0.3 * peak);
    clip = clip.subarray(Math.max(0, blow - Math.round(0.006 * RATE)));
  }

  const window = Math.round(0.05 * RATE);
  let loudest = 0;
  for (let i = 0; i + window <= clip.length; i += window >> 2) {
    let sum = 0;
    for (let j = i; j < i + window; j++) sum += clip[j]! ** 2;
    loudest = Math.max(loudest, sum / window);
  }
  const gain = 10 ** (LOUDEST / 20) / Math.sqrt(loudest);
  const fadeIn = (cut.fadeIn ?? 0.004) * RATE;
  const fadeOut = (cut.fadeOut ?? 0.05) * RATE;
  return clip.map((sample, i) => {
    const ramp = Math.min(1, i / fadeIn, (clip.length - 1 - i) / fadeOut);
    return bend(sample * gain) * Math.sin((ramp * Math.PI) / 2) ** 2;
  });
}

function bend(sample: number): number {
  const size = Math.abs(sample);
  const knee = CEILING / 2;
  if (size <= knee) return sample;
  return Math.sign(sample) * (knee + knee * Math.tanh((size - knee) / knee));
}

/** Integrated loudness, LUFS, by EBU R 128. */
function loudness(input: string[], filters: string): number {
  const report = execFileSync(
    'sh',
    [
      '-c',
      '"$@" 2>&1',
      'sh',
      'ffmpeg',
      '-nostats',
      ...input,
      '-af',
      `${filters},ebur128`,
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8', maxBuffer: 1 << 26 },
  );
  return Number(/Integrated loudness:\s+I:\s+(-?[\d.]+)/.exec(report)![1]);
}

function ffmpeg(args: string[], input?: Buffer): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { input, maxBuffer: 1 << 28 });
}

function round(seconds: number): number {
  return Math.round(seconds * 1e4) / 1e4;
}
