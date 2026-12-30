import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { SHOULDER } from '../src/card.ts';
import { BEHIND, flickFrame, flickSpot } from '../src/flick.ts';
import { CABINET, CUTS, FOLDER, TRAVEL, TRAY } from '../src/layout.ts';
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

it('leaves two in three tabs in sight beside the notebooks', () => {
  const [slot, out] = [
    { x: 0, row: 0 } as Parameters<typeof flickFrame>[0],
    CABINET.depth + TRAVEL,
  ];
  for (const viewport of [
    { width: 1440, height: 800 },
    { width: 390, height: 844 },
  ]) {
    const frame = flickFrame(slot, 3, out);
    const camera = new PerspectiveCamera(FIELD_OF_VIEW, viewport.width / viewport.height, 1, 1000);
    const at = standpoint(flickView(frame, viewport), {
      position: new Vector3(),
      quaternion: new Quaternion(),
    });
    camera.position.copy(at.position);
    camera.quaternion.copy(at.quaternion);
    camera.updateMatrixWorld();
    const across = (x: number, z: number) => new Vector3(x, frame.position.y, z).project(camera).x;
    const coil = across(frame.position.x - LARGEST.width / 2, frame.position.z);
    for (const foot of [3, TRAY.length - 5]) {
      // The letters on a tab leave its ends free.
      const ends = [-0.3, 0.3].map((share) => share * FOLDER.tabWidth);
      for (const cut of CUTS.slice(0, 2)) {
        expect(across(cut + ends[1]!, out - foot)).toBeLessThan(coil);
        expect(across(cut + ends[0]!, out - foot)).toBeGreaterThan(-1);
      }
    }
  }
});

it('keeps tabs between the round corners of their folders, which are clear of the sides of the drawer', () => {
  // Its shoulders, the corners, and by how much its place varies.
  for (const cut of CUTS)
    expect(Math.abs(cut) + 0.25 + FOLDER.tabWidth / 2 + SHOULDER).toBeLessThanOrEqual(
      FOLDER.width / 2 - 1,
    );
  expect(FOLDER.width / 2).toBeLessThan(TRAY.width / 2 - 0.5);
});
