import { coilOf, holeAt, notebookDimensions } from '@turner/cover';
import type { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { Notebooks } from '../src/notebooks.ts';

describe('notebooks', () => {
  it('have a ring of the coil in front of each hole', () => {
    const its = new Notebooks(1, false);
    const [, coils] = its.children as Mesh[];
    const { position } = coils!.geometry.attributes;
    const coil = coilOf(notebookDimensions(40));
    for (let hole = 0; hole < coil.holes; hole++) {
      const foot = -holeAt(coil, hole);
      let [inFront, behind] = [false, false];
      for (let i = 0; i < position!.count; i++) {
        if (Math.abs(position!.getY(i) - foot) > coil.pitch / 4) continue;
        const [x, z] = [position!.getX(i), position!.getZ(i)];
        if (x > 0.3 && z < -0.4) inFront = true;
        if (x < 0.1 && z < -0.9) behind = true;
      }
      expect(inFront && behind, `hole ${hole}`).toBe(true);
    }
    its.dispose();
  });
});
