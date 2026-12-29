import type { DisplayItem } from '@turner/core';

/** Path of a line drawn freehand: it bows a little, and thins where the pen is lifted. Units are points. */
function stroke(length: number, weight: number, variant: number): string {
  const [rise, dip, end] = [
    [-0.5, 0.45, -0.3],
    [0.4, -0.35, -0.6],
    [-0.2, 0.6, 0.35],
  ][variant]! as [number, number, number];
  // A short line has no room to wander.
  const sway = Math.min(1, length / 60);
  const f = (v: number): string => String(Math.round(v * 100) / 100);
  const [a, b] = [f(length * 0.3), f(length * 0.72)];
  const last = f(end * sway);
  const over = `C${a},${f(rise * sway - weight / 2)} ${b},${f(dip * sway - weight / 2)} ${f(length)},${last}`;
  const back = `C${b},${f(dip * sway + weight / 2)} ${a},${f(rise * sway + weight / 2)} 0,${f(weight * 0.7)}`;
  return `M0,0${over}${back}Z`;
}

/** A line under words or between them, as a writer draws one. The same place always gets the same line. */
export function penLine(x: number, y: number, length: number, weight: number): DisplayItem {
  // Half points, so that a painter that keeps the paths it has met does not fill up with them.
  const half = Math.max(2, Math.round(length * 2) / 2);
  const variant = Math.abs(Math.round(x + 3 * y)) % 3;
  return {
    type: 'path',
    x: round(x),
    y: round(y),
    scale: 1,
    d: stroke(half, Math.round(weight * 10) / 10, variant),
  };
}

const round = (v: number): number => Math.round(v * 100) / 100;
