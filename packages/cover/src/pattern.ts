import { hash } from './palette.ts';
import type { JacketPalette } from './spec.ts';

type Context = OffscreenCanvasRenderingContext2D;

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Fills an area with one of the stamped-cloth patterns, always the same one for the same title. */
export function drawPattern(ctx: Context, area: Area, title: string, palette: JacketPalette) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.width, area.height);
  ctx.clip();
  ctx.fillStyle = palette.accent;
  ctx.fillRect(area.x, area.y, area.width, area.height);
  ctx.strokeStyle = palette.paper;
  ctx.fillStyle = palette.paper;
  ctx.translate(area.x, area.y);
  const patterns = [leaves, fans, sprigs];
  patterns[(hash(title) >>> 8) % patterns.length]!(ctx, area.width, area.height, palette);
  ctx.restore();
}

/** Overlapping scallops, each ribbed like a fan of turning pages. */
function fans(ctx: Context, width: number, height: number, palette: JacketPalette) {
  const r = width / 8;
  const rows = Math.ceil(height / (r / 2)) + 2;
  ctx.lineWidth = r * 0.022;
  for (let row = 0; row <= rows; row++) {
    const y = row * (r / 2);
    for (let x = row % 2 ? 0 : r; x <= width + r; x += 2 * r) {
      ctx.beginPath();
      ctx.arc(x, y + r / 2, r, 0, Math.PI * 2);
      ctx.fillStyle = palette.accent;
      ctx.fill();
      ctx.stroke();
      for (let rib = 1; rib < 12; rib++) {
        const angle = Math.PI + (rib * Math.PI) / 12;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(angle) * r * 0.22, y + r / 2 + Math.sin(angle) * r * 0.22);
        ctx.lineTo(x + Math.cos(angle) * r * 0.88, y + r / 2 + Math.sin(angle) * r * 0.88);
        ctx.stroke();
      }
    }
  }
}

/** Upright leaves in a half-drop repeat, each split by its midrib. */
function leaves(ctx: Context, width: number, height: number) {
  const w = width / 9;
  const h = w * 1.9;
  for (let column = 0; column <= 9; column++) {
    for (let y = column % 2 ? 0 : -h / 2; y < height + h; y += h) {
      leaf(ctx, (column + 0.5) * w - w / 2, y + h / 2, w * 0.86, h * 0.9);
    }
  }
}

/** A stem with paired leaves, in a half-drop repeat. */
function sprigs(ctx: Context, width: number, height: number) {
  const w = width / 6;
  const h = w * 1.5;
  for (let column = 0; column <= 6; column++) {
    for (let y = column % 2 ? 0 : -h / 2; y < height + h; y += h) {
      ctx.save();
      ctx.translate(column * w, y + h / 2);
      ctx.lineWidth = w * 0.018;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.42);
      ctx.lineTo(0, -h * 0.2);
      ctx.stroke();
      leaf(ctx, 0, -h * 0.29, w * 0.17, h * 0.26);
      for (const side of [-1, 1]) {
        for (const [at, length] of [
          [-0.06, 0.3],
          [0.1, 0.34],
          [0.26, 0.3],
        ] as const) {
          ctx.save();
          ctx.translate(0, h * (at + 0.08));
          ctx.rotate(side * 0.95);
          leaf(ctx, 0, (-h * length) / 2 - h * 0.012, w * 0.16, h * length);
          ctx.restore();
        }
      }
      ctx.restore();
    }
  }
}

/** A pointed leaf in two halves, leaving the ground to show as its midrib. */
function leaf(ctx: Context, x: number, y: number, w: number, h: number) {
  const rib = w * 0.035;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x + side * rib, y - h / 2 + rib * 4);
    ctx.quadraticCurveTo(x + side * w, y, x + side * rib, y + h / 2 - rib * 4);
    ctx.closePath();
    ctx.fill();
  }
}

/** The series mark: an open book with one leaf mid-turn. (x, y) is the middle of its foot. */
export function drawMark(ctx: Context, x: number, y: number, width: number, color: string) {
  const r = width / 2;
  const at = (px: number, py: number) => [px * r, py * r] as const;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = width * 0.032;
  ctx.lineJoin = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(...at(side * 0.25, -0.24), ...at(side * 0.65, -0.24), ...at(side, -0.1));
    ctx.lineTo(...at(side, -0.62));
    ctx.bezierCurveTo(...at(side * 0.65, -0.76), ...at(side * 0.25, -0.76), ...at(0, -0.52));
    ctx.closePath();
    if (side < 0) ctx.fill();
    else ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, -0.52 * r);
  ctx.bezierCurveTo(...at(0.02, -0.95), ...at(0.3, -1.12), ...at(0.68, -1.2));
  ctx.stroke();
  ctx.restore();
}
