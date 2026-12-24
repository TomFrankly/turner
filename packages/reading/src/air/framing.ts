import {
  type BookExtent,
  fitRect,
  frameView,
  type Framing,
  type PageSide,
  type StudyView,
} from '@turner/scene/rig';
import { MathUtils } from 'three';

/**
 * Views of a book held in the air, over an imagined desk at y = 0. Compared with a real one it is seen
 * from nearer the front, tilted toward the reader as a book in the hands is.
 */
export function frameInAir(
  view: StudyView,
  aspect: number,
  book: BookExtent,
  side: PageSide,
): Framing {
  const { pageWidth: w, pageHeight: h, thickness } = book;
  if (view === 'close') return frameView(view, aspect, book, side);
  if (view === 'reading') {
    return fitRect(
      { minX: -w, maxX: w, minZ: -h / 2, maxZ: h / 2, y: thickness * 0.6 },
      { pitch: MathUtils.degToRad(77), yaw: 0, distance: h * 3.3 },
      aspect,
      { width: 0.9, height: 0.9 },
    );
  }
  // Closed: turned a little, so that the spine and the edges of the leaves say how thick it is.
  return fitRect(
    { minX: -w / 2, maxX: w / 2, minZ: -h / 2, maxZ: h / 2, y: thickness },
    { pitch: MathUtils.degToRad(63), yaw: MathUtils.degToRad(-17), distance: h * 3.3 },
    aspect,
    { width: 0.66, height: 0.66 },
  );
}
