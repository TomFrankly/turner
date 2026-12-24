import type { Context2D } from '../src/press.ts';

/** A piece of text as it was drawn, in the pixels of the canvas. */
export interface Drawn {
  text: string;
  size: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

/**
 * Stands in for a canvas where there is none. It draws nothing, but notes where text goes, with letters of a
 * plausible width: wide for ideographs, and taller than the capitals where they carry accents.
 */
export function recorder(): { ctx: Context2D; drawn: Drawn[] } {
  const drawn: Drawn[] = [];
  let state = { matrix: [1, 0, 0, 1, 0, 0] as Matrix, size: 10, spacing: 0 };
  const stack: (typeof state)[] = [];
  const transform = ([a, b, c, d, e, f]: Matrix) => {
    const m = state.matrix;
    state.matrix = [
      m[0] * a + m[2] * b,
      m[1] * a + m[3] * b,
      m[0] * c + m[2] * d,
      m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4],
      m[1] * e + m[3] * f + m[5],
    ];
  };
  const measure = (text: string) => {
    let width = 0;
    for (const c of text) {
      width +=
        (/[\u3000-\u9fff\uff00-\uffef]/.test(c)
          ? 1
          : /[\p{M}\u200d]/u.test(c)
            ? 0
            : c === ' '
              ? 0.25
              : 0.52) *
          state.size +
        state.spacing;
    }
    return {
      width,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: width - state.spacing,
      actualBoundingBoxAscent:
        state.size * (/[\u0590-\u9fff\u00c0-\u00de]/.test(text) ? 0.92 : 0.72),
      actualBoundingBoxDescent: state.size * (/[gjpqy,;\u0590-\u9fff]/.test(text) ? 0.24 : 0.01),
    };
  };
  const methods: Record<string, (...args: never[]) => unknown> = {
    save: () => stack.push({ ...state, matrix: [...state.matrix] }),
    restore: () => (state = stack.pop()!),
    translate: (x: number, y: number) => transform([1, 0, 0, 1, x, y]),
    scale: (x: number, y: number) => transform([x, 0, 0, y, 0, 0]),
    rotate: (angle: number) =>
      transform([Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]),
    measureText: measure,
    fillText: (text: string, x: number, y: number) => {
      const m = measure(text);
      const [a, b, c, d, e, f] = state.matrix;
      const at = (px: number, py: number) => [a * px + c * py + e, b * px + d * py + f] as const;
      const corners = [
        at(x, y - m.actualBoundingBoxAscent),
        at(x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent),
      ];
      const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
      drawn.push({
        text,
        size: state.size * Math.hypot(a, b),
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      });
    },
    getTransform: () => {
      const [a, , , d, e, f] = state.matrix;
      return {
        a,
        d,
        transformPoint: ({ x, y }: { x: number; y: number }) => ({ x: a * x + e, y: d * y + f }),
      };
    },
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
  };
  const properties: Record<string, unknown> = { letterSpacing: '0px' };
  const ctx = new Proxy({} as Record<string, unknown>, {
    has: () => true,
    get: (_, key: string) => methods[key] ?? properties[key] ?? (() => undefined),
    set: (_, key: string, value) => {
      if (key === 'font')
        state.size = Number.parseFloat(/([\d.e+-]+)px/.exec(value as string)![1]!);
      if (key === 'letterSpacing') state.spacing = Number.parseFloat(value as string);
      properties[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as Context2D, drawn };
}

/** For code that makes canvases of its own. Everything read back from one is empty. */
export class BlankCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext = () => recorder().ctx;
}
