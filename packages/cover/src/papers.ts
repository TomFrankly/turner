import type { PaperPattern } from './houses.ts';
import type { Context2D } from './press.ts';
import type { Random } from './random.ts';
import type { Steps } from './steps.ts';

/** Repeating patterns for the sides of a book, in hundredths of a centimetre, from the top left corner. */

export interface Inks {
  /** The colour of the paper, and three to print on it. */
  ground: string;
  first: string;
  second: string;
  third: string;
}

type Pattern = (ctx: Context2D, width: number, height: number, inks: Inks, random: Random) => Steps;

const TURN = Math.PI * 2;

export function* printPaper(
  pattern: PaperPattern,
  ctx: Context2D,
  width: number,
  height: number,
  inks: Inks,
  random: Random,
): Steps {
  ctx.fillStyle = inks.ground;
  ctx.fillRect(0, 0, width, height);
  yield* PATTERNS[pattern](ctx, width, height, inks, random);
}

/** A leaf from (x, y), pointing `angle` from upright, split along its midrib. */
function leaf(
  ctx: Context2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  breadth: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 1.2, -length * 0.04);
    ctx.quadraticCurveTo(side * breadth, -length * 0.5, side * 1.2, -length);
    ctx.fill();
  }
  ctx.restore();
}

function dot(ctx: Context2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TURN);
  ctx.fill();
}

const PATTERNS: Record<PaperPattern, Pattern> = {
  /** Overlapping scallops. */
  *fans(ctx, width, height, { ground, first, second }, random) {
    const r = 95 + 45 * random();
    const ribs = random() < 0.5 ? 0 : 11;
    for (let row = 0; row * (r / 2) < height + r; row++) {
      for (let x = row % 2 ? 0 : r; x <= width + r; x += 2 * r) {
        const y = row * (r / 2);
        ctx.fillStyle = ground;
        dot(ctx, x, y, r);
        ctx.strokeStyle = first;
        ctx.lineWidth = r * 0.035;
        ctx.beginPath();
        ctx.arc(x, y, r * 0.97, Math.PI, TURN);
        ctx.stroke();
        if (ribs) {
          ctx.beginPath();
          for (let rib = 1; rib < ribs; rib++) {
            const angle = Math.PI + (rib * Math.PI) / ribs;
            ctx.moveTo(x + Math.cos(angle) * r * 0.25, y + Math.sin(angle) * r * 0.25);
            ctx.lineTo(x + Math.cos(angle) * r * 0.86, y + Math.sin(angle) * r * 0.86);
          }
          ctx.lineWidth = r * 0.022;
          ctx.stroke();
        } else {
          for (const [at, color] of [
            [0.76, first],
            [0.55, second],
            [0.34, first],
          ] as const) {
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, r * at, Math.PI, TURN);
            ctx.stroke();
          }
        }
        ctx.fillStyle = second;
        dot(ctx, x, y - r * 0.1, r * 0.09);
      }
      yield;
    }
  },

  /** Upright leaves in a half-drop repeat. */
  *leaves(ctx, width, height, { first, second }, random) {
    const w = 110 + 60 * random();
    const h = w * (1.5 + 0.5 * random());
    const tilt = random() < 0.5 ? 0 : 0.5;
    for (let column = 0; (column - 0.5) * w < width; column++) {
      for (let row = -1; row * h < height; row++) {
        const y = (row + (column % 2 ? 0.5 : 1)) * h + h * 0.4;
        ctx.fillStyle = (row + column) % 3 === 0 ? second : first;
        leaf(ctx, column * w, y, row % 2 ? tilt : -tilt, h * 0.86, w * 0.62);
      }
      yield;
    }
  },

  /** Stems with paired leaves and a berry. */
  *sprigs(ctx, width, height, { first, second }, random) {
    const w = 170 + 60 * random();
    const h = w * 1.35;
    const pairs = random() < 0.5 ? 2 : 3;
    for (let column = 0; (column - 0.5) * w < width; column++) {
      for (let row = -1; row * h < height; row++) {
        ctx.save();
        ctx.translate(column * w, (row + (column % 2 ? 0.5 : 1)) * h + h * 0.2);
        ctx.strokeStyle = ctx.fillStyle = first;
        ctx.lineWidth = w * 0.02;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.36);
        ctx.quadraticCurveTo(w * 0.05, 0, 0, -h * 0.24);
        ctx.stroke();
        leaf(ctx, 0, -h * 0.17, 0, h * 0.26, w * 0.12);
        for (let i = 0; i < pairs; i++) {
          const y = h * (-0.05 + (i * 0.36) / pairs);
          for (const side of [-1, 1]) leaf(ctx, 0, y, side * 1, h * 0.27, w * 0.1);
        }
        ctx.fillStyle = second;
        for (const side of [-1, 1]) dot(ctx, side * w * 0.17, -h * 0.26, w * 0.035);
        ctx.restore();
      }
      yield;
    }
  },

  /** A trellis with a small flower in every diamond. */
  *lattice(ctx, width, height, { first, second }, random) {
    const w = 130 + 60 * random();
    const h = w * (1.2 + 0.5 * random());
    const double = random() < 0.5;
    ctx.strokeStyle = first;
    for (const offset of double ? [-6, 6] : [0]) {
      ctx.lineWidth = double ? 3.5 : 6;
      ctx.beginPath();
      const reach = Math.ceil(height / h) + 1;
      for (let i = -reach; i * w < width + w; i++) {
        ctx.moveTo(i * w + offset, 0);
        ctx.lineTo((i + reach) * w + offset, reach * h);
        ctx.moveTo((i + reach) * w + offset, 0);
        ctx.lineTo(i * w + offset, reach * h);
      }
      ctx.stroke();
    }
    yield;
    for (let row = 0; row * (h / 2) < height + h; row++) {
      for (let column = 0; column * w < width + w; column++) {
        const [x, y] = [(column + (row % 2 ? 0 : 0.5)) * w, (row * h) / 2];
        ctx.fillStyle = second;
        for (let i = 0; i < 4; i++) leaf(ctx, x, y, (i * TURN) / 4, w * 0.2, w * 0.11);
        ctx.fillStyle = first;
        dot(ctx, x + w / 2, y, w * 0.05);
      }
      yield;
    }
  },

  /** Stars of two sizes. */
  *stars(ctx, width, height, { first, second }, random) {
    const w = 105 + 60 * random();
    const points = random() < 0.5 ? 4 : 6;
    for (let row = 0; row * w * 0.62 < height + w; row++) {
      for (let column = 0; column * w < width + w; column++) {
        const large = (row + column * 2) % 3 === 0;
        ctx.fillStyle = large ? second : first;
        ctx.save();
        ctx.translate((column + (row % 2) / 2) * w, row * w * 0.62);
        const r = w * (large ? 0.27 : 0.12);
        ctx.beginPath();
        for (let i = 0; i < points * 2; i++) {
          const angle = (i * Math.PI) / points;
          const reach = i % 2 ? r * 0.27 : r;
          ctx.lineTo(Math.sin(angle) * reach, -Math.cos(angle) * reach);
        }
        ctx.fill();
        ctx.restore();
      }
      yield;
    }
  },

  /** Marbled paper: bands of colour drawn into arches by a comb. */
  *marble(ctx, width, height, { ground, first, second, third }, random) {
    const tooth = 62 + 40 * random();
    const lift = tooth * (1.5 + random());
    const colors = [first, ground, second, first, ground, third, ground];
    const drift = Array.from({ length: 4 }, () => random() * TURN);
    let y = -lift;
    for (let band = 0; y < height + lift; band++) {
      const depth = 14 + 34 * random() ** 1.6;
      ctx.fillStyle = colors[Math.floor(random() * colors.length)]!;
      ctx.beginPath();
      for (let x = -4; x <= width + 8; x += 7) {
        // Each tooth drags the colour down sharply, and it hangs in arches between them.
        const phase =
          x / tooth + 0.12 * Math.sin(y / 170 + drift[0]!) + 0.05 * Math.sin(y / 47 + drift[1]!);
        const arch = Math.abs(Math.sin(phase * Math.PI)) ** 0.6;
        const sway =
          9 * Math.sin(x / 210 + y / 300 + drift[2]!) + 5 * Math.sin(x / 71 + band + drift[3]!);
        ctx.lineTo(x, y + lift * (1 - arch) + sway);
      }
      ctx.lineTo(width + 8, height + 2 * lift);
      ctx.lineTo(-4, height + 2 * lift);
      ctx.fill();
      y += depth;
      if (band % 3 === 0) yield;
    }
  },

  /** Paste paper: wavy lines combed through wet colour. */
  *combed(ctx, width, height, { first, second }, random) {
    const comb = 5 + Math.floor(random() * 3);
    const gap = 15;
    const strip = (comb + 1.2) * gap;
    const wave = 150 + 120 * random();
    const swing = 26 + 26 * random();
    ctx.lineCap = 'round';
    for (let i = -1; i * strip < width + strip; i++) {
      ctx.strokeStyle = i % 3 === 0 ? second : first;
      ctx.lineWidth = gap * 0.42;
      for (let t = 0; t < comb; t++) {
        const x = i * strip + t * gap;
        ctx.beginPath();
        for (let y = -10; y <= height + 10; y += 14) {
          ctx.lineTo(x + swing * Math.sin((y / wave) * Math.PI + (i % 2) * Math.PI * 0.5), y);
        }
        ctx.stroke();
      }
      yield;
    }
  },

  /** Short strokes in staggered rows, as cut with a gouge. */
  *dashes(ctx, width, height, { first, second }, random) {
    const w = 58 + 30 * random();
    const h = w * (1.6 + random());
    const slant = (random() - 0.5) * 0.9;
    const every = 3 + Math.floor(random() * 3);
    for (let row = 0; row * h * 0.5 < height + h; row++) {
      for (let column = 0; column * w < width + w; column++) {
        ctx.fillStyle = (column + row) % every === 0 ? second : first;
        ctx.save();
        ctx.translate((column + (row % 2) / 2) * w, row * h * 0.5);
        ctx.rotate(slant);
        ctx.beginPath();
        ctx.ellipse(0, 0, w * 0.115, h * 0.33, 0, 0, TURN);
        ctx.fill();
        ctx.restore();
      }
      yield;
    }
  },

  /** Interlaced circles, whose overlaps make four-petalled flowers. */
  *petals(ctx, width, height, { first, second }, random) {
    const r = 80 + 45 * random();
    const bold = random() < 0.6;
    for (let row = 0; row * r < height + r; row++) {
      for (let column = 0; column * r < width + r; column++) {
        const [x, y] = [column * r, row * r];
        ctx.fillStyle = first;
        const middle = [x + r / 2, y + r / 2] as const;
        if ((row + column) % 2) {
          ctx.save();
          ctx.translate(...middle);
          for (let i = 0; i < 4; i++) {
            ctx.rotate(TURN / 4);
            ctx.beginPath();
            ctx.moveTo(0, -r * 0.08);
            ctx.quadraticCurveTo(r * (bold ? 0.42 : 0.26), -r * 0.45, 0, -r * 0.95);
            ctx.quadraticCurveTo(-r * (bold ? 0.42 : 0.26), -r * 0.45, 0, -r * 0.08);
            ctx.fill();
          }
          ctx.restore();
        } else {
          ctx.fillStyle = second;
          dot(ctx, ...middle, r * 0.1);
        }
      }
      yield;
    }
  },

  /** Regimental stripes. */
  *stripes(ctx, width, _height, { first, second, third }, random) {
    const height = _height;
    const repeat = [first, second, first, third, second].map((color) => ({
      color,
      stripe: 10 + 62 * random() ** 2,
      gap: 14 + 50 * random(),
    }));
    let x = -20;
    for (let i = 0; x < width; i++) {
      const { color, stripe, gap } = repeat[i % repeat.length]!;
      ctx.fillStyle = color;
      ctx.fillRect(x, 0, stripe, height);
      x += stripe + gap;
    }
    yield;
  },

  /** A woven check. */
  *plaid(ctx, width, height, { first, second, third }, random) {
    const size = 170 + 130 * random();
    const lines = [
      { at: 0, width: 0.34, color: first, alpha: 0.5 },
      { at: 0.46, width: 0.07, color: second, alpha: 0.85 },
      { at: 0.64, width: 0.17, color: third, alpha: 0.5 },
      { at: 0.88, width: 0.035, color: second, alpha: 0.85 },
    ];
    ctx.save();
    for (const across of [true, false]) {
      const length = across ? height : width;
      for (const line of lines) {
        ctx.globalAlpha = line.alpha;
        ctx.fillStyle = line.color;
        for (let at = line.at * size - size * 0.2; at < length; at += size) {
          if (across) ctx.fillRect(0, at, width, line.width * size);
          else ctx.fillRect(at, 0, line.width * size, height);
        }
        yield;
      }
    }
    ctx.restore();
  },

  /** Chips of coloured stone. */
  *terrazzo(ctx, width, height, { first, second, third }, random) {
    const cell = 88;
    const colors = [first, first, second, third];
    for (let y = -cell; y < height + cell; y += cell) {
      for (let x = -cell; x < width + cell; x += cell) {
        const [cx, cy] = [x + cell * (0.2 + 0.6 * random()), y + cell * (0.2 + 0.6 * random())];
        const r = cell * (0.13 + 0.36 * random() ** 1.5);
        const corners = 4 + Math.floor(random() * 3);
        const turn = random() * TURN;
        ctx.fillStyle = colors[Math.floor(random() * colors.length)]!;
        ctx.beginPath();
        for (let i = 0; i < corners; i++) {
          const angle = turn + ((i + 0.5 * random()) / corners) * TURN;
          const reach = r * (0.7 + 0.5 * random());
          ctx.lineTo(cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach);
        }
        ctx.fill();
      }
      yield;
    }
  },

  /** Half squares, turned one way or another. */
  *triangles(ctx, width, height, { first, second, third }, random) {
    const size = width / (6 + Math.floor(random() * 4));
    const wild = random() < 0.5;
    const colors = [first, first, second, third];
    for (let row = 0; row * size < height; row++) {
      for (let column = 0; column * size < width; column++) {
        const turn = wild ? Math.floor(random() * 4) : (row + column) % 2 ? 0 : 1;
        ctx.save();
        ctx.translate((column + 0.5) * size, (row + 0.5) * size);
        ctx.rotate((turn * TURN) / 4);
        ctx.fillStyle = colors[Math.floor(random() * colors.length)]!;
        ctx.beginPath();
        // A hair too large, so that no seams show between neighbours.
        const half = size / 2 + 0.4;
        ctx.moveTo(-half, -half);
        ctx.lineTo(half, -half);
        ctx.lineTo(-half, half);
        ctx.fill();
        ctx.restore();
      }
      yield;
    }
  },

  /** Rows of rolling lines. */
  *waves(ctx, width, height, { first, second }, random) {
    const w = 170 + 90 * random();
    const h = w * 0.34;
    for (let row = 0; row * h < height + 2 * h; row++) {
      const shift = (row % 2) * w * 0.5;
      ctx.strokeStyle = row % 4 === 1 ? second : first;
      for (const [offset, weight] of [
        [0, 0.13],
        [0.34, 0.05],
      ] as const) {
        ctx.lineWidth = h * weight;
        ctx.beginPath();
        for (let x = -20; x <= width + 20; x += 9) {
          ctx.lineTo(x, (row + offset) * h + h * 0.34 * Math.sin(((x + shift) / w) * TURN));
        }
        ctx.stroke();
      }
      yield;
    }
  },

  /** Round flowers scattered among leaves. */
  *blooms(ctx, width, height, { ground, first, second, third }, random) {
    const cell = 215 + 60 * random();
    const count = 6 + Math.floor(random() * 4);
    for (let row = -1; row * cell * 0.8 < height + cell; row++) {
      for (let column = -1; column * cell < width + cell; column++) {
        const x = (column + (row & 1) * 0.5 + 0.16 * (random() - 0.5)) * cell;
        const y = (row + 0.16 * (random() - 0.5)) * cell * 0.8;
        const r = cell * (0.2 + 0.09 * random());
        ctx.fillStyle = first;
        const turn = random() * TURN;
        for (let i = 0; i < 3; i++) leaf(ctx, x, y, turn + (i * TURN) / 3, r * 2, r * 0.62);
        ctx.fillStyle = (row + column) & 1 ? second : third;
        for (let i = 0; i < count; i++) {
          const angle = turn + (i / count) * TURN;
          dot(ctx, x + Math.cos(angle) * r * 0.58, y + Math.sin(angle) * r * 0.58, r * 0.36);
        }
        ctx.fillStyle = ground;
        dot(ctx, x, y, r * 0.3);
        ctx.fillStyle = first;
        dot(ctx, x, y, r * 0.14);
      }
      yield;
    }
  },
};
