import { levelOf } from './design.ts';
import type { Figure } from './houses.ts';
import type { Inks } from './papers.ts';
import type { Context2D } from './press.ts';
import type { Random } from './random.ts';
import type { Steps } from './steps.ts';

/** Abstract compositions, each drawn to fill a given area, in hundredths of a centimetre. */

const TURN = Math.PI * 2;

export function* drawFigure(
  figure: Figure,
  ctx: Context2D,
  width: number,
  height: number,
  inks: Inks,
  random: Random,
): Steps {
  ctx.fillStyle = inks.ground;
  ctx.fillRect(0, 0, width, height);
  yield* FIGURES[figure](ctx, width, height, inks, random);
}

function disc(ctx: Context2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TURN);
  ctx.fill();
}

function shuffled<T>(items: readonly T[], random: Random): T[] {
  const order = [...items];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

type Draw = (ctx: Context2D, width: number, height: number, inks: Inks, random: Random) => Steps;

const FIGURES: Record<Figure, Draw> = {
  /** Circles within circles about a point near an edge. */
  *rings(ctx, width, height, { ground, first, second, third }, random) {
    const [x, y] = [width * (random() < 0.5 ? 0.12 : 0.88), height * (0.3 + 0.6 * random())];
    const count = 7 + Math.floor(random() * 6);
    const reach = Math.hypot(width, height) * 0.82;
    const colors = [first, ground, second, ground, third, ground];
    for (let i = count; i > 0; i--) {
      disc(ctx, x, y, (reach * i) / count, colors[i % colors.length]!);
      yield;
    }
    disc(ctx, x, y, (reach / count) * 0.45, first);
  },

  /** Overlapping discs of transparent ink. */
  *discs(ctx, width, height, { ground, first, second, third }, random) {
    const side = Math.min(width, height);
    const turn = random() * TURN;
    const count = 3 + Math.floor(random() * 2);
    ctx.save();
    ctx.globalCompositeOperation = levelOf(ground) > 0.25 ? 'multiply' : 'screen';
    for (let i = 0; i < count; i++) {
      const angle = turn + (i / count) * TURN;
      const r = side * (0.25 + 0.13 * random());
      disc(
        ctx,
        width / 2 + Math.cos(angle) * width * 0.2,
        height / 2 + Math.sin(angle) * height * 0.2,
        r,
        [first, second, third][i % 3]!,
      );
    }
    ctx.restore();
    yield;
  },

  /** A quilt of quarter circles. */
  *quarters(ctx, width, height, { ground, first, second, third }, random) {
    const columns = 3 + Math.floor(random() * 2);
    const rows = Math.max(1, Math.round((height / width) * columns));
    const [w, h] = [width / columns, height / rows];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const [a, b, c] = shuffled([ground, first, second, third], random) as [
          string,
          string,
          string,
        ];
        ctx.save();
        ctx.translate((column + 0.5) * w, (row + 0.5) * h);
        ctx.fillStyle = a;
        ctx.fillRect(-w / 2 - 0.5, -h / 2 - 0.5, w + 1, h + 1);
        const flip = [random() < 0.5 ? 1 : -1, random() < 0.5 ? 1 : -1] as const;
        ctx.scale(...flip);
        const sweep = (r: number, color: string) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(-w / 2, -h / 2);
          ctx.ellipse(-w / 2, -h / 2, w * r, h * r, 0, 0, TURN / 4);
          ctx.fill();
        };
        if (random() < 0.8) {
          sweep(1, b);
          if (random() < 0.55) sweep(0.52, random() < 0.5 ? c : a);
        } else {
          ctx.fillStyle = b;
          ctx.beginPath();
          ctx.ellipse(0, 0, w * 0.32, h * 0.32, 0, 0, TURN);
          ctx.fill();
        }
        ctx.restore();
      }
      yield;
    }
  },

  /** A sun and its beams over a horizon. */
  *rays(ctx, width, height, { ground, first, second, third }, random) {
    const [x, y] = [width * (0.3 + 0.4 * random()), height * (0.6 + 0.2 * random())];
    const beams = 14 + 2 * Math.floor(random() * 6);
    const reach = Math.hypot(width, height);
    ctx.fillStyle = first;
    for (let i = 0; i < beams; i++) {
      const angle = (i / beams) * TURN;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
      const next = angle + TURN / beams / 2;
      ctx.lineTo(x + Math.cos(next) * reach, y + Math.sin(next) * reach);
      ctx.fill();
    }
    yield;
    const r = Math.min(width, height) * (0.17 + 0.07 * random());
    disc(ctx, x, y, r * 1.22, ground);
    disc(ctx, x, y, r, second);
    ctx.fillStyle = third;
    ctx.fillRect(0, y + r * 0.35, width, height - y);
    ctx.fillStyle = ground;
    for (let i = 1; i < 4; i++) {
      ctx.fillRect(0, y + r * 0.35 + (i * (height - y - r * 0.35)) / 4, width, 5);
    }
  },

  /** Hills one behind the other, and a sun or moon. */
  *hills(ctx, width, height, { first, second, third }, random) {
    disc(
      ctx,
      width * (0.2 + 0.6 * random()),
      height * (0.2 + 0.1 * random()),
      width * (0.09 + 0.07 * random()),
      second,
    );
    const layers = 4;
    for (let i = 0; i < layers; i++) {
      const base = height * (0.36 + (0.5 * i) / layers);
      const [a, b] = [random() * TURN, random() * TURN];
      const swing = height * 0.075;
      const long = width * (0.5 + 0.4 * random());
      ctx.fillStyle = i % 2 ? first : third;
      ctx.beginPath();
      ctx.moveTo(-10, height + 10);
      for (let x = -10; x <= width + 10; x += 12) {
        ctx.lineTo(
          x,
          base +
            swing * Math.sin((x / long) * TURN + a) +
            swing * 0.4 * Math.sin((x / long) * 9 + b),
        );
      }
      ctx.lineTo(width + 10, height + 10);
      ctx.fill();
      // Furrows on every other hill.
      if (i % 2) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = third;
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let k = 1; k < 7; k++) {
          for (let x = -10; x <= width + 10; x += 12) {
            const y =
              base + k * k * 5 + k * 16 + swing * Math.sin((x / long) * TURN + a) * (1 - k * 0.08);
            if (x < 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.restore();
      }
      yield;
    }
  },

  /** Lines of equal height about two summits. */
  *contours(ctx, width, height, { first, second }, random) {
    const summits = [0, 1].map((i) => ({
      x: width * (i ? 0.62 + 0.3 * random() : 0.1 + 0.3 * random()),
      y: height * (i ? 0.55 + 0.35 * random() : 0.1 + 0.35 * random()),
      phases: Array.from({ length: 3 }, () => random() * TURN),
      color: i ? second : first,
    }));
    ctx.lineWidth = 6.5;
    // Marching outwards, the nearer summit's lines cover the farther one's by way of a clip.
    for (const [i, summit] of summits.entries()) {
      const other = summits[1 - i]!;
      ctx.save();
      // The half-plane on this summit's side of the perpendicular bisector.
      const [mx, my] = [(summit.x + other.x) / 2, (summit.y + other.y) / 2];
      const angle = Math.atan2(other.y - summit.y, other.x - summit.x);
      ctx.translate(mx, my);
      ctx.rotate(angle);
      const reach = Math.hypot(width, height) * 1.5;
      ctx.beginPath();
      ctx.rect(-reach, -reach, reach - 5, 2 * reach);
      ctx.rotate(-angle);
      ctx.translate(-mx, -my);
      ctx.clip();
      ctx.strokeStyle = summit.color;
      for (let ring = 1; ring < 34; ring++) {
        const r = ring * 42;
        const [p, q, s] = summit.phases as [number, number, number];
        ctx.beginPath();
        for (let step = 0; step <= 72; step++) {
          const t = (step / 72) * TURN;
          const wobble =
            1 +
            0.16 * Math.sin(2 * t + p) +
            0.08 * Math.sin(3 * t + q + ring * 0.05) +
            0.035 * Math.sin(5 * t + s);
          ctx.lineTo(summit.x + Math.cos(t) * r * wobble, summit.y + Math.sin(t) * r * wobble);
        }
        ctx.stroke();
        if (ring % 2 === 0) yield;
      }
      ctx.restore();
      disc(ctx, summit.x, summit.y, 15, summit.color);
    }
  },

  /** Blocks that climb across the page. */
  *steps(ctx, width, height, { first, second, third }, random) {
    const columns = 5 + Math.floor(random() * 4);
    const w = width / columns;
    const up = random() < 0.5;
    const colors = shuffled([first, second, third], random);
    for (let i = 0; i < columns; i++) {
      const rank = up ? i : columns - 1 - i;
      const top = height * (0.86 - (0.78 * rank) / (columns - 1));
      ctx.fillStyle = colors[0]!;
      ctx.fillRect(i * w, top, w + 0.5, height - top);
      ctx.fillStyle = colors[1]!;
      ctx.fillRect(i * w, top + (height - top) * 0.55, w + 0.5, height);
      if (rank % 2) {
        ctx.fillStyle = colors[2]!;
        ctx.fillRect(i * w, top, w + 0.5, Math.min(w, height - top));
      }
    }
    yield;
  },

  /** Paths of planets. */
  *orbits(ctx, width, height, { ground, first, second, third }, random) {
    const [x, y] = [width * (0.35 + 0.3 * random()), height * (0.42 + 0.16 * random())];
    const tilt = (random() - 0.5) * 1.4;
    const flat = 0.35 + 0.5 * random();
    const colors = [second, first, third];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    for (let i = 7; i > 0; i--) {
      const r = width * 0.125 * i;
      ctx.strokeStyle = first;
      ctx.lineWidth = i % 3 ? 5 : 10;
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r * flat, 0, 0, TURN);
      ctx.stroke();
      const angle = random() * TURN;
      const [px, py] = [Math.cos(angle) * r, Math.sin(angle) * r * flat];
      const size = width * (0.02 + 0.045 * random());
      disc(ctx, px, py, size * 1.35, ground);
      disc(ctx, px, py, size, colors[i % 3]!);
      yield;
    }
    disc(ctx, 0, 0, width * 0.085, second);
    ctx.restore();
  },

  /** Rows of nested arches. */
  *arches(ctx, width, height, { ground, first, second, third }, random) {
    const columns = 2 + Math.floor(random() * 3);
    const w = width / columns;
    const rows = Math.max(1, Math.round(height / (w * 1.25)));
    const h = height / rows;
    const colors = shuffled([first, second, third], random);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        for (let i = 0; i < 5; i++) {
          const r = (w / 2) * (1 - i * 0.2);
          ctx.fillStyle = i % 2 ? ground : colors[(i / 2 + row + column) % 3]!;
          const x = (column + 0.5) * w;
          const top = row * h + w * 0.04 + (w / 2 - r);
          ctx.beginPath();
          ctx.arc(x, top + r, Math.max(2, r - 4), Math.PI, TURN);
          ctx.lineTo(x + Math.max(2, r - 4), (row + 1) * h);
          ctx.lineTo(x - Math.max(2, r - 4), (row + 1) * h);
          ctx.fill();
        }
      }
      yield;
    }
  },

  /** Upright bars of many heights, like the pipes of an organ. */
  *columns(ctx, width, height, { first, second, third }, random) {
    const count = 11 + Math.floor(random() * 12);
    const w = width / count;
    const phase = random() * TURN;
    const pace = 0.5 + random();
    for (let i = 0; i < count; i++) {
      const rise = 0.52 + 0.34 * Math.sin(phase + (i / count) * TURN * pace);
      ctx.fillStyle = [first, first, second, first, third][Math.floor(random() * 5)]!;
      const top = height * (1 - rise);
      ctx.beginPath();
      ctx.roundRect(i * w + w * 0.14, top, w * 0.72, height, [w * 0.36, w * 0.36, 0, 0]);
      ctx.fill();
    }
    yield;
  },
};
