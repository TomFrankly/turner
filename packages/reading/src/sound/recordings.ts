import table from './clips.json';
import { Shuffle, type Random } from './variety.ts';

// MP3 because it is the one compact format that every browser's decodeAudioData accepts.
const urls = {
  book: new URL('../../assets/sound/book.mp3', import.meta.url).href,
  clock: new URL('../../assets/sound/clock.mp3', import.meta.url).href,
  garden: new URL('../../assets/sound/garden.mp3', import.meta.url).href,
  carriage: new URL('../../assets/sound/carriage.mp3', import.meta.url).href,
  hearth: new URL('../../assets/sound/hearth.mp3', import.meta.url).href,
  embers: new URL('../../assets/sound/embers.mp3', import.meta.url).href,
};
export type RecordingName = keyof typeof urls;

/** The long recordings hold nothing above 8 kHz; decoding them at this rate halves their memory. */
const BED_RATE = 24_000;
const CLIP_RATE = 44_100;

const loaded = new Map<RecordingName, Promise<AudioBuffer>>();

/** Fetches and decodes a recording once. A failed attempt is forgotten, so that a later one may succeed. */
export function load(name: RecordingName): Promise<AudioBuffer> {
  let buffer = loaded.get(name);
  if (!buffer) {
    buffer = fetchAndDecode(urls[name], name in table ? CLIP_RATE : BED_RATE);
    buffer.catch(() => loaded.delete(name));
    loaded.set(name, buffer);
  }
  return buffer;
}

/** Lets go of a recording, a minute of which takes some 10 MB. It plays to its end where it is playing. */
export function forget(name: RecordingName): void {
  loaded.delete(name);
}

async function fetchAndDecode(url: string, rate: number): Promise<AudioBuffer> {
  const response = await fetch(url, { priority: 'low' });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const data = url.endsWith('.json') ? unpacked(await response.json()) : response.arrayBuffer();
  // An offline context decodes without waiting for a gesture.
  return new OfflineAudioContext(1, 1, rate).decodeAudioData(await data);
}

/** Some hosts refuse MP3 files, so a build may hold the recordings as text; see `packAssets`. */
function unpacked({ base64 }: { base64: string }): ArrayBuffer {
  return Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0)).buffer;
}

type Sheet = keyof typeof table;

/** Some decoders leave the encoder's delay in place; playing on a little keeps the tail either way. */
const SPARE_TAIL = 0.05;

/** One file of short clips, several of each kind, dealt so that none is heard twice running. */
export class Clips<S extends Sheet> {
  readonly #places: Record<string, number[][]>;
  readonly #order: Record<string, Shuffle>;

  constructor(
    private readonly context: BaseAudioContext,
    sheet: S,
    private readonly buffer: AudioBuffer,
    random?: Random,
  ) {
    this.#places = table[sheet];
    this.#order = Object.fromEntries(
      Object.entries(this.#places).map(([kind, clips]) => [
        kind,
        new Shuffle(clips.length, random),
      ]),
    );
  }

  /** Starts the next clip of a kind. */
  play(
    kind: keyof (typeof table)[S] & string,
    to: AudioNode,
    { at = this.context.currentTime, rate = 1 } = {},
  ): void {
    const [offset, seconds] = this.#places[kind]![this.#order[kind]!.next()]!;
    const source = new AudioBufferSourceNode(this.context, {
      buffer: this.buffer,
      playbackRate: rate,
    });
    source.connect(to);
    source.start(at, offset!, seconds! + SPARE_TAIL);
  }

  /** Sets a passage that goes round without a seam playing from anywhere in it, until it is stopped. */
  goRound(
    kind: keyof (typeof table)[S] & string,
    to: AudioNode,
    rate: number,
  ): AudioBufferSourceNode {
    const [offset, seconds] = this.#places[kind]![0]!;
    const source = new AudioBufferSourceNode(this.context, {
      buffer: this.buffer,
      playbackRate: rate,
      loop: true,
      loopStart: offset!,
      loopEnd: offset! + seconds!,
    });
    source.connect(to);
    source.start(this.context.currentTime, offset! + Math.random() * seconds!);
    return source;
  }
}
