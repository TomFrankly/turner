import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type BookExtent, eyeDirection, frameView, type StudyView } from '../src/framing.ts';

const book: BookExtent = { pageWidth: 14, pageHeight: 21, thickness: 3 };
const ASPECTS = { ultrawide: 21 / 9, laptop: 16 / 10, square: 1, tablet: 3 / 4, phone: 390 / 844 };

function cameraFor(view: StudyView, aspect: number, extent = book): PerspectiveCamera {
  const framing = frameView(view, aspect, extent);
  const camera = new PerspectiveCamera(framing.fov, aspect);
  camera.position
    .copy(framing.target)
    .addScaledVector(eyeDirection(framing.pitch, framing.yaw), framing.distance);
  camera.lookAt(framing.target);
  camera.updateMatrixWorld();
  return camera;
}

function project(camera: PerspectiveCamera, minX: number, maxX: number, y: number, halfZ: number) {
  const corners = [
    [minX, -halfZ],
    [maxX, -halfZ],
    [minX, halfZ],
    [maxX, halfZ],
  ].map(([x, z]) => new Vector3(x, y, z).project(camera));
  return {
    left: Math.min(...corners.map((c) => c.x)),
    right: Math.max(...corners.map((c) => c.x)),
    bottom: Math.min(...corners.map((c) => c.y)),
    top: Math.max(...corners.map((c) => c.y)),
  };
}

describe('frameView', () => {
  for (const [name, aspect] of Object.entries(ASPECTS)) {
    it(`fills a ${name} frame with the whole spread, centred, when reading`, () => {
      const box = project(cameraFor('reading', aspect), -14, 14, 1.8, 10.5);
      expect(box.right).toBeLessThan(0.96);
      expect(box.top).toBeLessThan(0.96);
      expect(Math.max(box.right, box.top)).toBeGreaterThan(0.88);
      expect(box.left).toBeCloseTo(-box.right, 2);
      expect(box.bottom).toBeCloseTo(-box.top, 2);
    });

    it(`keeps the closed book in a ${name} frame, below the middle, in the desk view`, () => {
      const box = project(cameraFor('desk', aspect), 0, 14, 3, 10.5);
      expect(box.left).toBeGreaterThan(-0.95);
      expect(box.right).toBeLessThan(0.95);
      expect(box.bottom).toBeGreaterThan(-0.98);
      expect((box.top + box.bottom) / 2).toBeLessThan(0);
    });
  }

  it('fits either page, whole, to a phone in the close view', () => {
    for (const side of ['left', 'right'] as const) {
      const { fov, target, pitch, yaw, distance } = frameView('close', ASPECTS.phone, book, side);
      const camera = new PerspectiveCamera(fov, ASPECTS.phone);
      camera.position.copy(target).addScaledVector(eyeDirection(pitch, yaw), distance);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const box = project(camera, side === 'left' ? -14 : 0, side === 'left' ? 0 : 14, 1.8, 10.5);
      expect(box.left).toBeGreaterThan(-1);
      expect(box.right).toBeLessThan(1);
      expect(box.right - box.left).toBeGreaterThan(1.85);
      expect(box.top + box.bottom).toBeCloseTo(0, 1);
    }
  });

  it('shows a page all but rectangular when reading', () => {
    for (const aspect of Object.values(ASPECTS)) {
      const camera = cameraFor('reading', aspect);
      const width = (z: number): number =>
        new Vector3(14, 1.8, z).project(camera).x - new Vector3(0, 1.8, z).project(camera).x;
      expect(width(-10.5) / width(10.5)).toBeGreaterThan(0.955);
    }
  });

  it('magnifies the page in the close view', () => {
    const width = (view: StudyView, aspect: number): number => {
      const box = project(cameraFor(view, aspect), 0, 14, 1.8, 10.5);
      return box.right - box.left;
    };
    for (const aspect of Object.values(ASPECTS)) {
      expect(width('close', aspect)).toBeGreaterThan(1.1 * width('reading', aspect));
    }
  });

  it('adapts to a book of another size', () => {
    const folio = { pageWidth: 22, pageHeight: 32, thickness: 5 };
    const box = project(cameraFor('reading', 1.6, folio), -22, 22, 3, 16);
    expect(box.right).toBeLessThan(0.96);
    expect(box.top).toBeLessThan(0.96);
  });
});
