import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { BEHIND, flickFrame, flickSpot } from '../src/flick.ts';
import { CABINET, TRAVEL } from '../src/layout.ts';
import { LARGEST } from '../src/notes.ts';
import { FIELD_OF_VIEW, flickView, standpoint } from '../src/views.ts';

it.each([
  [1000, 680],
  [1440, 800],
  [2200, 900],
  [390, 844],
])(
  'shows every notebook that is flicked through, also under the pointer, at %i x %i',
  (width, height) => {
    const frame = flickFrame(
      { x: 0, row: 0 } as Parameters<typeof flickFrame>[0],
      3,
      CABINET.depth + TRAVEL,
    );
    const viewport = { width, height };
    const camera = new PerspectiveCamera(FIELD_OF_VIEW, width / height, 1, 1000);
    const at = standpoint(flickView(frame, viewport), {
      position: new Vector3(),
      quaternion: new Quaternion(),
    });
    camera.position.copy(at.position);
    camera.quaternion.copy(at.quaternion);
    camera.updateMatrixWorld();
    for (let i = 0; i <= BEHIND; i++) {
      const spot = flickSpot(i, 0, 1, { x: 0, y: 0, z: 0, lean: 0, roll: 0 } as Parameters<
        typeof flickSpot
      >[3]);
      const half = LARGEST.height / 2;
      const top = new Vector3(
        spot.x,
        spot.y + Math.cos(spot.lean) * half,
        spot.z + Math.sin(spot.lean) * half,
      );
      expect(top.add(frame.position).project(camera).y).toBeLessThan(0.99);
    }
  },
);
