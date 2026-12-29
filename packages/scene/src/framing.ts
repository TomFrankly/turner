import { Box3, MathUtils, Vector3 } from 'three';

export type StudyView = 'desk' | 'reading' | 'close';
export type PageSide = 'left' | 'right';

/** The book as the camera sees it, in cm. Page sizes exclude the boards. */
export interface BookExtent {
  pageWidth: number;
  pageHeight: number;
  /** Height of the closed book, boards included. */
  thickness: number;
}

/** A camera pose, as an orbit about a target. Angles are in radians. */
export interface Framing {
  target: Vector3;
  /** Angle of the line of sight below the horizontal. */
  pitch: number;
  /** Rotation about the vertical; positive moves the eye to the right. */
  yaw: number;
  distance: number;
  /** Vertical field of view, degrees. */
  fov: number;
}

/** Unit vector from the target to the eye. */
export function eyeDirection(pitch: number, yaw: number, out = new Vector3()): Vector3 {
  return out.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw));
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
}

/**
 * Centres `rect` in the frame and makes it fill no more than the given fraction of the width and
 * height, by moving the eye at a fixed field of view or by choosing the field of view at a fixed
 * distance. Perspective makes the near edge larger than the far one, so this is solved by iteration.
 */
export function fitRect(
  { minX, maxX, minZ, maxZ, y }: Rect,
  pose: Parameters<typeof fitPoints>[1],
  aspect: number,
  fill: { width: number; height: number },
): Framing {
  const corners = [
    new Vector3(minX, y, minZ),
    new Vector3(maxX, y, minZ),
    new Vector3(minX, y, maxZ),
    new Vector3(maxX, y, maxZ),
  ];
  return fitPoints(corners, pose, aspect, fill);
}

/** The same for any points, of which the first is as high as what the eye is to look at. */
export function fitPoints(
  points: readonly Vector3[],
  pose: { pitch: number; yaw: number } & ({ fov: number } | { distance: number }),
  aspect: number,
  fill: { width: number; height: number },
): Framing {
  let tanY = Math.tan(MathUtils.degToRad('fov' in pose ? pose.fov : 30) / 2);
  let distance = 'distance' in pose ? pose.distance : 60;
  const toEye = eyeDirection(pose.pitch, pose.yaw);
  const right = new Vector3(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw));
  const up = new Vector3().crossVectors(toEye, right);
  const target = new Box3().setFromPoints([...points]).getCenter(new Vector3());
  target.y = points[0]!.y;
  const offset = new Vector3();
  for (let pass = 0; pass < 24; pass++) {
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const corner of points) {
      offset.subVectors(corner, target);
      const depth = distance - offset.dot(toEye);
      const u = offset.dot(right) / (depth * tanY * aspect);
      const v = offset.dot(up) / (depth * tanY);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    target.x += ((minU + maxU) / 2) * distance * tanY * aspect * Math.cos(pose.yaw);
    target.z -= (((minV + maxV) / 2) * distance * tanY) / Math.sin(pose.pitch);
    const scale = Math.max((maxU - minU) / 2 / fill.width, (maxV - minV) / 2 / fill.height);
    if ('fov' in pose) distance *= scale;
    else tanY *= scale;
  }
  const { pitch, yaw } = pose;
  return { target, pitch, yaw, distance, fov: MathUtils.radToDeg(2 * Math.atan(tanY)) };
}

/**
 * The pose for a view, given the frame's width / height. `side` is the page that a frame too narrow
 * for both shows in the close view.
 */
export function frameView(
  view: StudyView,
  aspect: number,
  book: BookExtent,
  side: PageSide = 'right',
): Framing {
  const { pageWidth: w, pageHeight: h, thickness } = book;
  // An open book's pages lie at about half the closed height, or a little above.
  const pagesY = thickness * 0.6;

  if (view === 'desk') {
    // The closed book lies to the right of its spine.
    const cover = { minX: 0, maxX: w, minZ: -h / 2, maxZ: h / 2, y: thickness };
    const portrait = MathUtils.smoothstep(1.35 - aspect, 0, 0.8);
    const framing = fitRect(
      cover,
      {
        pitch: MathUtils.degToRad(MathUtils.lerp(28, 38, portrait)),
        yaw: MathUtils.degToRad(MathUtils.lerp(17, 7, portrait)),
        fov: MathUtils.lerp(42, 50, portrait),
      },
      aspect,
      { width: MathUtils.lerp(0.235, 0.5, portrait), height: 0.25 },
    );
    // Look past the book, so that it rests low in the frame with the lit room above it.
    const lift = framing.distance * Math.tan(MathUtils.degToRad(framing.fov / 2));
    framing.target.y += lift * MathUtils.lerp(0.7, 0.4, portrait);
    framing.target.x -= lift * MathUtils.lerp(0.2, 0, portrait);
    return framing;
  }

  // Text is easiest to read square on. From nearly overhead, and from well back with a narrow field
  // of view, a page is within 4% of rectangular whatever the shape of the frame; the remaining tilt
  // and the swell of the leaves are enough to keep it an object.
  const overhead = { pitch: MathUtils.degToRad(83), yaw: 0, distance: h * 3.4 };

  if (view === 'reading') {
    const spread = { minX: -w, maxX: w, minZ: -h / 2, maxZ: h / 2, y: pagesY };
    return fitRect(spread, overhead, aspect, { width: 0.915, height: 0.93 });
  }

  // Leaning in: one page across a narrow frame, the text of both across a wide one.
  const wide = MathUtils.smoothstep(aspect, 0.9, 1.4);
  const half = MathUtils.lerp(w / 2, w * 0.84, wide);
  const area = {
    minX: -half,
    maxX: half,
    minZ: MathUtils.lerp(-h / 2, -h * 0.4, wide),
    maxZ: MathUtils.lerp(h / 2, h * 0.1, wide),
    y: pagesY,
  };
  const framing = fitRect(area, { ...overhead, distance: h * 3 }, aspect, {
    width: 0.96,
    height: MathUtils.lerp(0.93, 2, wide),
  });
  framing.target.x = MathUtils.lerp(side === 'left' ? -w / 2 : w / 2, 0, wide);
  return framing;
}
