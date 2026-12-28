import { notebookDimensions } from '@turner/cover/notebook-size';
import { PerspectiveCamera, Vector3, type Camera } from 'three';
import { BookInteraction } from '../src/book-interaction.ts';
import { BookObject } from '../src/book-object.ts';
import type { FlyingLeaf } from '../src/flying-leaf.ts';

// Plays pointer input into a whole book the way a browser would and judges the page as it is drawn.

const VIEW = { width: 1440, height: 900 };

/** Enough of a canvas for the book's small procedural textures. */
function stubCanvas(): void {
  const context = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'getImageData'
          ? (_x: number, _y: number, w: number, h: number) => ({
              data: new Uint8ClampedArray(w * h * 4).fill(200),
            })
          : () => ({ addColorStop() {} }),
      set: () => true,
    },
  );
  const element = () => ({ width: 1, height: 1, getContext: () => context });
  Object.assign(globalThis, { document: { createElement: element } });
}

/** Deterministic noise in 0..1. */
export function noise(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

export interface Frame {
  time: number;
  /** Selected points of the drawn leaf and the normals there, as consecutive xyz triples. */
  points: Float64Array;
  normals: Float64Array;
  /** Point of the page that was taken, its target, whether the leaf is still in the air. */
  held: Vector3;
  target: Vector3;
  progress: number;
  flying: boolean;
  grabbed: boolean;
}

export interface Conditions {
  /** Refresh rate of the display, Hz. */
  display: number;
  /** Reports of the mouse per second. */
  mouse: number;
  /** One event per frame, as Chrome sends them, or every report. */
  coalesced?: boolean;
  /** Amplitude of the hand's tremor, pixels. */
  tremor?: number;
  leavesTurned?: number;
  /** A notebook of this many leaves instead of a bound book. */
  notebook?: number;
  /** The machine has other things to do: frames of uneven length and now and then one of 30 to 60 ms. */
  busy?: boolean;
}

/** Where the pointer aims, book-local, at a time in seconds; null when the button is up. */
export type Path = (time: number) => { x: number; y: number; z: number } | null;

export interface Script {
  duration: number;
  /** Omitted for a turn by keyboard. */
  path?: Path;
  /** Sees the leaf in every frame. */
  each?: (leaf: FlyingLeaf) => void;
}

export class Rig {
  readonly book: BookObject;
  readonly camera: Camera;
  readonly interaction: BookInteraction;
  private readonly element = new EventTarget();
  private readonly conditions: Conditions;
  private readonly random = noise(7);

  constructor(conditions: Conditions) {
    this.conditions = conditions;
    stubCanvas();
    const camera = new PerspectiveCamera(35, VIEW.width / VIEW.height, 1, 400);
    camera.position.set(0, 46, 27);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld();
    this.camera = camera;
    const { notebook } = conditions;
    this.book = new BookObject({
      dimensions: notebook
        ? notebookDimensions(notebook)
        : {
            pageWidth: 14,
            pageHeight: 21,
            leafCount: 188,
            leafThickness: 0.0148,
            boardThickness: 0.28,
            boardSquare: 0.3,
          },
      rasterizer: {
        pageCount: 0,
        rasterize: () => new Promise(() => {}),
      } as never,
      cover: (notebook
        ? { front: { width: 10, height: 10 }, plastic: '#246', inside: '#357', coil: '#135' }
        : {
            front: { width: 10, height: 10 },
            back: { width: 10, height: 10 },
            spine: { width: 10, height: 10 },
            clothColor: '#234',
            endpaperColor: '#eee',
          }) as never,
      initialPage: (conditions.leavesTurned ?? 94) * 2,
    });
    Object.assign(this.element, {
      style: {},
      getBoundingClientRect: () => ({ left: 0, top: 0, ...VIEW }),
      setPointerCapture() {},
      releasePointerCapture() {},
      hasPointerCapture: () => false,
    });
    this.interaction = new BookInteraction(this.book, camera, this.element as HTMLElement);
    this.book.open();
    for (let i = 0; i < 400; i++) this.book.update(1 / 60);
  }

  get leaf(): FlyingLeaf | undefined {
    return this.book['leaves'].find((leaf) => leaf.inUse);
  }

  private pixel(p: { x: number; y: number; z: number }, time: number): { x: number; y: number } {
    const { tremor = 0 } = this.conditions;
    const v = this.book.local.localToWorld(new Vector3(p.x, p.y, p.z)).project(this.camera);
    return {
      x: Math.round(((v.x + 1) / 2) * VIEW.width + tremor * Math.sin(2 * Math.PI * 9 * time)),
      y: Math.round(((1 - v.y) / 2) * VIEW.height + tremor * Math.sin(2 * Math.PI * 7.3 * time)),
    };
  }

  private send(type: string, at: { x: number; y: number }, time: number): void {
    const event = new Event(type);
    Object.assign(event, {
      clientX: at.x,
      clientY: at.y,
      pointerId: 1,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      isPrimary: true,
      pointerType: 'mouse',
    });
    Object.defineProperty(event, 'timeStamp', { value: time * 1000 });
    this.element.dispatchEvent(event);
  }

  play(script: Script): Frame[] {
    const { display, mouse, coalesced = true } = this.conditions;
    const { path } = script;
    const { book, random } = this;
    const frames: Frame[] = [];
    let time = 0;
    let sampled = 0;
    let down = false;
    let last = { x: NaN, y: NaN };
    let u = 1;
    let v = 0.5;
    if (!path) book.next();
    while (time < script.duration) {
      // Displays are regular; what varies is how long frames take, and now and then one is missed.
      const { busy = false } = this.conditions;
      let dt = (random() < 0.02 ? 2 : 1) / display + (random() - 0.5) * (busy ? 0.006 : 0.0006);
      if (busy && random() < 0.05) dt += 0.03 + 0.03 * random();
      time += dt;
      const queue: { at: { x: number; y: number }; time: number }[] = [];
      // Once in a while the mouse has nothing to say for a frame or two, then catches up.
      if (path && (random() > 0.05 || !down)) {
        while (sampled + 1 / mouse <= time) {
          sampled += 1 / mouse;
          const aim = path(sampled);
          if (!aim) {
            if (down) this.send('pointerup', last, sampled);
            down = false;
            continue;
          }
          const at = this.pixel(aim, sampled);
          if (!down) {
            this.send('pointerdown', at, sampled);
            down = true;
            last = at;
            const leaf = this.leaf;
            if (leaf) {
              u = leaf.sheet['holdU'];
              v = leaf.sheet['holdV'];
            }
          } else if (at.x !== last.x || at.y !== last.y) {
            queue.push({ at, time: sampled });
            last = at;
          }
        }
        if (down) {
          for (const event of coalesced ? queue.slice(-1) : queue)
            this.send('pointermove', event.at, event.time);
        }
      }
      book.update(dt);
      const { leaf } = this;
      if (leaf) {
        script.each?.(leaf);
        frames.push(this.snapshot(leaf, time, u, v));
      } else if (frames.length > 0 && (!path || !down)) break;
    }
    return frames;
  }

  private snapshot(leaf: FlyingLeaf, time: number, u: number, v: number): Frame {
    const { columns, rows, positions, normals } = leaf['surface'];
    const at = (a: number, b: number) =>
      (Math.round(b * (rows - 1)) * columns + Math.round(a * (columns - 1))) * 3;
    const places = [0.25, 0.5, 0.75, 1].flatMap((a) =>
      [0, 0.25, 0.5, 0.75, 1].map((b) => at(a, b)),
    );
    const frame: Frame = {
      time,
      points: new Float64Array(places.flatMap((i) => [...positions.subarray(i, i + 3)])),
      normals: new Float64Array(places.flatMap((i) => [...normals.subarray(i, i + 3)])),
      held: new Vector3().fromArray(positions, at(u, v)),
      target: this.interaction['target'].clone(),
      progress: leaf.sheet.progress,
      flying: leaf.flight !== null,
      grabbed: leaf.sheet.grabbed,
    };
    return frame;
  }
}

/** What is left of a signal above about 8 Hz: its difference from a Gaussian average. */
function rough(frames: Frame[], key: 'points' | 'normals', from: number, to: number) {
  const sigma = 0.0166;
  let peak = 0;
  let squares = 0;
  let count = 0;
  for (let i = 0; i < frames.length; i++) {
    const { time } = frames[i]!;
    if (time < from + 3 * sigma || time > to - 3 * sigma) continue;
    const here = frames[i]![key];
    for (let k = 0; k < here.length; k += 3) {
      // A local straight-line fit, so that uneven sampling does not pass for roughness.
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      const a = [0, 0, 0];
      const b = [0, 0, 0];
      for (let j = i; j >= 0 && time - frames[j]!.time < 3 * sigma; j--) add(j);
      for (let j = i + 1; j < frames.length && frames[j]!.time - time < 3 * sigma; j++) add(j);
      function add(j: number) {
        const t = frames[j]!.time - time;
        const w = Math.exp((-t * t) / (2 * sigma * sigma));
        s0 += w;
        s1 += w * t;
        s2 += w * t * t;
        for (let q = 0; q < 3; q++) {
          a[q] = a[q]! + w * frames[j]![key][k + q]!;
          b[q] = b[q]! + w * t * frames[j]![key][k + q]!;
        }
      }
      const det = s0 * s2 - s1 * s1;
      let d2 = 0;
      for (let q = 0; q < 3; q++) d2 += (here[k + q]! - (a[q]! * s2 - b[q]! * s1) / det) ** 2;
      peak = Math.max(peak, Math.sqrt(d2));
      squares += d2;
      count++;
    }
  }
  return { rms: Math.sqrt(squares / Math.max(count, 1)), peak };
}

/** Trembling of the page above 8 Hz between two times: millimetres and degrees. */
export function buzz(frames: Frame[], from: number, to: number) {
  const p = rough(frames, 'points', from, to);
  const n = rough(frames, 'normals', from, to);
  const degrees = 180 / Math.PI;
  return {
    rms: p.rms * 10,
    peak: p.peak * 10,
    tilt: n.rms * degrees,
    flicker: n.peak * degrees,
  };
}

/**
 * Swaying of the page between two times, mm: the largest departure of any point from its own path smoothed
 * over about 0.2 s, by a fitted parabola. It sees swings of 2 Hz and more, which `buzz` does not.
 */
export function sway(frames: Frame[], from: number, to: number): number {
  const sigma = 0.07;
  let most = 0;
  for (const { time, points } of frames) {
    if (time < from || time > to) continue;
    const near = frames.filter((frame) => Math.abs(frame.time - time) < 3 * sigma);
    const s = [0, 0, 0, 0, 0];
    const terms = near.map((frame) => {
      const t = frame.time - time;
      const w = Math.exp((-t * t) / (2 * sigma * sigma));
      for (let k = 0; k < 5; k++) s[k] = s[k]! + w * t ** k;
      return { t, w, points: frame.points };
    });
    const [s0, s1, s2, s3, s4] = s as [number, number, number, number, number];
    const a = s2 * s4 - s3 * s3;
    const b = s2 * s3 - s1 * s4;
    const c = s1 * s3 - s2 * s2;
    const determinant = s0 * a + s1 * b + s2 * c;
    for (let k = 0; k < points.length; k += 3) {
      const off = [0, 1, 2].map((q) => {
        let smooth = 0;
        for (const { t, w, points: p } of terms) smooth += w * (a + b * t + c * t * t) * p[k + q]!;
        return points[k + q]! - smooth / determinant;
      });
      most = Math.max(most, Math.hypot(...off));
    }
  }
  return most * 10;
}

/** Largest distance, mm, by which any point strays from its last position between two times. */
export function wander(frames: Frame[], from: number, to: number): number {
  const some = frames.filter((frame) => frame.time >= from && frame.time <= to);
  const end = some.at(-1)!.points;
  let most = 0;
  for (const { points } of some)
    for (let k = 0; k < end.length; k += 3)
      most = Math.max(
        most,
        Math.hypot(
          points[k]! - end[k]!,
          points[k + 1]! - end[k + 1]!,
          points[k + 2]! - end[k + 2]!,
        ),
      );
  return most * 10;
}

/**
 * How a page comes down after `from`, when it was let go. `wobble` adds up all upward movement of each point of the page
 * within 8 mm of where it ends, mm; `settle` is the time from first being that near to lying within
 * 0.2 mm; `jolt` is the largest change of speed from one frame to the next so close to it,
 * cm/s; `reversals` counts reversals larger than 0.1 mm.
 */
export function landing(frames: Frame[], from: number) {
  const after = frames.filter((frame) => frame.time >= from);
  const end = after.at(-1)!;
  // A bent page first springs straight, and lifts what lay near the spine. Landing begins below 3 cm.
  const high = after.findLastIndex(({ points }) =>
    points.some((value, i) => i % 3 === 1 && value - end.points[i]! > 3),
  );
  const some = after.slice(Math.max(high, 0));
  let wobble = 0;
  let reversals = 0;
  let settle = 0;
  let jolt = 0;
  for (let k = 0; k < end.points.length; k += 3) {
    let low = Infinity;
    let sum = 0;
    let first = -1;
    let quiet = -1;
    let rate = NaN;
    let excursion = 0;
    for (let i = 0; i < some.length; i++) {
      const { points, time } = some[i]!;
      const y = points[k + 1]! - end.points[k + 1]!;
      const distance = Math.hypot(
        points[k]! - end.points[k]!,
        y,
        points[k + 2]! - end.points[k + 2]!,
      );
      if (distance > 0.02) quiet = -1;
      else if (quiet < 0) quiet = time;
      if (distance > 0.8) {
        first = -1;
        low = Infinity;
        rate = NaN;
        sum = 0;
        excursion = 0;
        continue;
      }
      if (first < 0) first = time;
      if (i > 0) {
        const before = some[i - 1]!;
        const speed = (points[k + 1]! - before.points[k + 1]!) / (time - before.time);
        if (!Number.isNaN(rate)) jolt = Math.max(jolt, Math.abs(speed - rate));
        rate = speed;
      }
      if (y > low) {
        if (excursion <= 0.01 && y - low > 0.01) reversals++;
        excursion = Math.max(excursion, y - low);
        if (i > 0) sum += Math.max(0, points[k + 1]! - some[i - 1]!.points[k + 1]!);
      }
      if (y < low) {
        low = y;
        excursion = 0;
      }
    }
    wobble = Math.max(wobble, sum * 10);
    settle = Math.max(settle, quiet - first);
  }
  return { wobble, reversals, settle, jolt };
}
