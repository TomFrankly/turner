import { MathUtils, Vector3 } from 'three';

export type StudyView = 'desk' | 'reading' | 'close';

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
  return out.set(
    Math.cos(pitch) * Math.sin(yaw),
    Math.sin(pitch),
    Math.cos(pitch) * Math.cos(yaw),
  );
}

interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
}

/**
 * Finds the nearest pose from which `rect` fills no more than the given fraction of the frame's
 * width and height, centred in the frame. Perspective makes the near edge larger than the far one,
 * so both centring and distance are solved by iteration.
 */
function fitRect(
  rect: Rect,
  pose: { pitch: number; yaw: number; fov: number },
  aspect: number,
  fill: { width: number; height: number },
): Framing {
  const tanY = Math.tan(MathUtils.degToRad(pose.fov) / 2);
  const tanX = tanY * aspect;
  const toEye = eyeDirection(pose.pitch, pose.yaw);
  const right = new Vector3(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw));
  const up = new Vector3().crossVectors(toEye, right);
  const target = new Vector3(
    (rect.minX + rect.maxX) / 2,
    rect.y,
    (rect.minZ + rect.maxZ) / 2,
  );
  const corners = [
    new Vector3(rect.minX, rect.y, rect.minZ),
    new Vector3(rect.maxX, rect.y, rect.minZ),
    new Vector3(rect.minX, rect.y, rect.maxZ),
    new Vector3(rect.maxX, rect.y, rect.maxZ),
  ];
  let distance = 60;
  const offset = new Vector3();
  for (let pass = 0; pass < 24; pass++) {
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const corner of corners) {
      offset.subVectors(corner, target);
      const depth = distance - offset.dot(toEye);
      const u = offset.dot(right) / (depth * tanX);
      const v = offset.dot(up) / (depth * tanY);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    target.x += ((minU + maxU) / 2) * distance * tanX * Math.cos(pose.yaw);
    target.z -= (((minV + maxV) / 2) * distance * tanY) / Math.sin(pose.pitch);
    distance *= Math.max((maxU - minU) / 2 / fill.width, (maxV - minV) / 2 / fill.height);
  }
  return { ...pose, target, distance };
}

/** The pose for a view, given the frame's width / height. */
export function frameView(view: StudyView, aspect: number, book: BookExtent): Framing {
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
        pitch: MathUtils.degToRad(MathUtils.lerp(23, 32, portrait)),
        yaw: MathUtils.degToRad(MathUtils.lerp(17, 7, portrait)),
        fov: MathUtils.lerp(42, 50, portrait),
      },
      aspect,
      { width: MathUtils.lerp(0.235, 0.5, portrait), height: 0.25 },
    );
    // Look past the book, so that it rests low in the frame with the lit room above it.
    const lift = framing.distance * Math.tan(MathUtils.degToRad(framing.fov / 2));
    framing.target.y += lift * MathUtils.lerp(0.56, 0.36, portrait);
    framing.target.x -= lift * MathUtils.lerp(0.2, 0, portrait);
    return framing;
  }

  if (view === 'reading') {
    const spread = { minX: -w, maxX: w, minZ: -h / 2, maxZ: h / 2, y: pagesY };
    return fitRect(
      spread,
      { pitch: MathUtils.degToRad(66), yaw: 0, fov: 34 },
      aspect,
      { width: 0.94, height: 0.88 },
    );
  }

  // Leaning in: one page across a narrow frame, the whole text block's width across a wide one.
  const wide = MathUtils.smoothstep(aspect, 0.9, 1.4);
  const half = MathUtils.lerp(w / 2, w, wide);
  const area = { minX: -half, maxX: half, minZ: -h * 0.32, maxZ: h * 0.18, y: pagesY };
  const framing = fitRect(
    area,
    { pitch: MathUtils.degToRad(68), yaw: 0, fov: 34 },
    aspect,
    { width: 0.96, height: 2 },
  );
  framing.target.x = MathUtils.lerp(w / 2, 0, wide);
  return framing;
}
