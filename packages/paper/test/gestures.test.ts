import { describe, expect, it } from 'vitest';
import { PaperSheet, SheetSurface } from '../src/index.ts';
import { FRAME, HEIGHT, SPINE, WIDTH, gestures, measure, openBook } from './gestures.ts';

const make = () =>
  new PaperSheet({ width: WIDTH, height: HEIGHT, support: openBook, spine: SPINE });

/** Mechanical energy per gram relative to the desk, erg/g. */
function energy(sheet: PaperSheet): number {
  const { solver: s } = sheet;
  let sum = 0;
  let mass = 0;
  for (let i = 0; i < s.count; i++) {
    if (s.w[i] === 0) continue;
    const m = 1 / s.w[i]!;
    mass += m;
    sum += m * (981 * s.y[i]! + (s.vx[i]! ** 2 + s.vy[i]! ** 2 + s.vz[i]! ** 2) / 2);
  }
  return sum / mass;
}

describe.each(Object.entries(gestures))('%s', (name, gesture) => {
  // Asked to fold up along its own spine, the sheet may crumple a little; it must still recover.
  const impossible = name === 'impossible places';

  it('moves like paper and comes to rest flat', () => {
    const sheet = make();
    let peak = 0;
    let time = 0;
    while (time < gesture.end + 3 && !(time > gesture.end && sheet.atRest)) {
      gesture.drive(sheet, time);
      sheet.step(FRAME);
      time += FRAME;
      const shape = measure(sheet, openBook);
      expect(shape.penetration).toBeLessThan(impossible ? 0.4 : 0.03);
      if (!impossible) {
        // The sheet as a whole keeps its size; only next to the fingertips does an edge give more.
        expect(shape.strain).toBeLessThan(0.004);
        expect(shape.stretch).toBeLessThan(0.045);
        expect(shape.compression).toBeLessThan(0.035);
        // A sheet bent like cloth over a sphere-like bulge would exceed this by far: 2.4 sr is what
        // the point of one tight cone at the fingertips takes, and it vanishes when they let go.
        expect(shape.gauss).toBeLessThan(2.6);
      }
      peak = Math.max(peak, energy(sheet));
    }
    // Lifted to its full height and thrown at 2 m/s, a page has 981·16 + 200²/2 erg/g.
    expect(peak).toBeLessThan(981 * 16 + 200 ** 2 / 2);

    expect(sheet.atRest).toBe(true);
    expect(time - gesture.end).toBeLessThan(1.2);
    if (!impossible) expect(sheet.side).toBe(gesture.lands);
    expect(sheet.progress).toBeCloseTo(sheet.side === 'left' ? 1 : 0, 1);
    const flat = measure(sheet, openBook);
    expect(flat.clearance).toBeLessThan(0.05);
    expect(flat.gauss).toBeLessThan(0.01);
    expect(flat.shear).toBeLessThan(0.005);
  });

  it('is deterministic', () => {
    const run = () => {
      const sheet = make();
      for (let frame = 0; frame < 60; frame++) {
        gesture.drive(sheet, frame * FRAME);
        sheet.step(FRAME);
      }
      return sheet.positions;
    };
    expect(run()).toEqual(run());
  });
});

describe('time', () => {
  it('gives the same motion at any frame rate', () => {
    const at = (rate: number) => {
      const sheet = make();
      sheet.turnTo('left');
      for (let frame = 0; frame < rate / 2; frame++) sheet.step(1 / rate);
      return sheet.positions;
    };
    const reference = at(60);
    for (const rate of [30, 144, 240]) {
      const other = at(rate);
      // Half a second falls between two ticks at some rates, so allow a tick of motion.
      reference.forEach((value, i) => expect(Math.abs(value - other[i]!)).toBeLessThan(2));
    }
  });

  it('survives hitches', () => {
    const sheet = make();
    sheet.turnTo('left');
    for (const dt of [0.016, 3, 0, 0.25, -1, 0.001, 1, 0.1]) sheet.step(dt);
    for (let frame = 0; frame < 120; frame++) sheet.step(FRAME);
    expect(sheet.atRest).toBe(true);
    expect(sheet.side).toBe('left');
    expect(measure(sheet, openBook).stretch).toBeLessThan(0.005);
  });
});

describe('support', () => {
  it('sleeps until the ground moves', () => {
    let rise = 0;
    const support = { heightAt: (x: number, z: number) => openBook.heightAt(x, z) + rise };
    const sheet = new PaperSheet({ width: WIDTH, height: HEIGHT, support, spine: SPINE });
    sheet.step(FRAME);
    expect(sheet.atRest).toBe(true);
    rise = 0.3;
    sheet.step(FRAME);
    expect(sheet.atRest).toBe(false);
    for (let frame = 0; frame < 120; frame++) sheet.step(FRAME);
    expect(sheet.atRest).toBe(true);
    expect(measure(sheet, support).penetration).toBe(0);
  });
});

describe('SheetSurface', () => {
  it('passes through the simulated points and bends smoothly between them', () => {
    const sheet = make();
    sheet.grab(0.97, 0.95);
    for (let frame = 0; frame < 40; frame++) {
      sheet.dragTo(5, 7, 5);
      sheet.step(FRAME);
    }
    const factor = 4;
    const surface = new SheetSurface(sheet.columns, sheet.rows, factor);
    surface.update(sheet.positions);
    for (let r = 0; r < sheet.rows; r++) {
      for (let c = 0; c < sheet.columns; c++) {
        const i = (r * sheet.columns + c) * 3;
        const k = (r * factor * surface.columns + c * factor) * 3;
        for (let a = 0; a < 3; a++) {
          expect(surface.positions[k + a]).toBeCloseTo(sheet.positions[i + a]!, 4);
        }
      }
    }
    const { normals, columns } = surface;
    for (let i = 0; i < normals.length - columns * 3; i += 3) {
      const right = (i / 3) % columns < columns - 1 ? i + 3 : i;
      for (const j of [right, i + columns * 3]) {
        const cos =
          normals[i]! * normals[j]! +
          normals[i + 1]! * normals[j + 1]! +
          normals[i + 2]! * normals[j + 2]!;
        expect(cos).toBeGreaterThan(Math.cos(0.25));
      }
    }
  });
});
