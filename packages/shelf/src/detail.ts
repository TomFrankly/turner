import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';

const SIZE = 128;

/** Layers of the detail texture. */
export const DETAIL = { cloth: 0, paper: 1, leather: 2, leaves: 3 } as const;

/**
 * Close-up texture of the binding materials, computed: slope in x and y in red and green, a shade in
 * blue. Each layer tiles.
 */
export function detailTexture(): DataArrayTexture {
  const data = new Uint8Array(SIZE * SIZE * 4 * 4);
  const heights = [weave(), fibres(), grain(), edges()];
  heights.forEach((height, layer) => {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const at = (dx: number, dy: number) =>
          height[((y + dy + SIZE) % SIZE) * SIZE + ((x + dx + SIZE) % SIZE)]!;
        const o = ((layer * SIZE + y) * SIZE + x) * 4;
        data[o] = byte(0.5 - (at(1, 0) - at(-1, 0)) * 0.5);
        data[o + 1] = byte(0.5 - (at(0, 1) - at(0, -1)) * 0.5);
        data[o + 2] = byte(at(0, 0));
        data[o + 3] = 255;
      }
    }
  });
  const texture = new DataArrayTexture(data, SIZE, SIZE, 4);
  texture.format = RGBAFormat;
  texture.type = UnsignedByteType;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);

/** Plain weave, 32 threads across, each a little thicker or thinner than the next. */
function weave(): Float32Array {
  const random = randomFrom(11);
  const threads = 32;
  const weights = Array.from({ length: threads * 2 }, () => 0.75 + 0.35 * random());
  return fill((x, y) => {
    const [u, v] = [(x / SIZE) * threads, (y / SIZE) * threads];
    const over = (Math.floor(u) + Math.floor(v)) % 2 === 0;
    const across = Math.sin((u % 1) * Math.PI) * weights[Math.floor(u)]!;
    const along = Math.sin((v % 1) * Math.PI) * weights[threads + Math.floor(v)]!;
    return 0.2 + 0.7 * (over ? across * (0.6 + 0.4 * along) : along * (0.6 + 0.4 * across));
  });
}

function fibres(): Float32Array {
  const fine = noise(32, 3);
  const coarse = noise(8, 5);
  return fill((x, y) => 0.45 + 0.1 * fine(x, y) + 0.1 * coarse(x, y));
}

/** Pebbled goatskin: the ridges between scattered cells. */
function grain(): Float32Array {
  const random = randomFrom(23);
  const cells = 11;
  const points = Array.from({ length: cells * cells }, () => [random(), random()] as const);
  return fill((x, y) => {
    const [u, v] = [(x / SIZE) * cells, (y / SIZE) * cells];
    let first = 9;
    let second = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const [cx, cy] = [Math.floor(u) + i, Math.floor(v) + j];
        const point = points[((cy + cells) % cells) * cells + ((cx + cells) % cells)]!;
        const distance = Math.hypot(cx + point[0] - u, cy + point[1] - v);
        if (distance < first) [first, second] = [distance, first];
        else if (distance < second) second = distance;
      }
    }
    return Math.min(1, 0.25 + 1.3 * (second - first));
  });
}

/** The edges of a block of leaves: streaks along y, gathered in signatures. */
function edges(): Float32Array {
  const random = randomFrom(31);
  const leaves = Array.from({ length: SIZE }, (_, x) => {
    const signature = 1 - 0.35 * Math.exp(-(((x % 16) - 8) ** 2) / 1.5);
    return (0.62 + 0.38 * random()) * signature;
  });
  const drift = noise(6, 7);
  return fill((x, y) => leaves[x]! * (0.92 + 0.08 * drift(x, y)));
}

function fill(height: (x: number, y: number) => number): Float32Array {
  return Float32Array.from({ length: SIZE * SIZE }, (_, i) =>
    height(i % SIZE, Math.floor(i / SIZE)),
  );
}

/** Tiling value noise with `cells` cells to a side. */
function noise(cells: number, seed: number): (x: number, y: number) => number {
  const random = randomFrom(seed);
  const values = Float32Array.from({ length: cells * cells }, random);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const [u, v] = [(x / SIZE) * cells, (y / SIZE) * cells];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const at = (a: number, b: number) => values[((j + b) % cells) * cells + ((i + a) % cells)]!;
    const [s, t] = [smooth(u - i), smooth(v - j)];
    return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
  };
}

/** Mulberry32. */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
