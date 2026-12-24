import { Vector3 } from 'three';

/**
 * Where things stand in the room. World centimetres: the desk top is y = 0, the book's spine is the
 * origin, the reader sits at +z and the window is in the left-hand wall.
 */

export const DESK = { width: 150, depth: 75, thickness: 3.2, centerZ: -5 } as const;

export const ROOM = {
  leftX: -135,
  backZ: -150,
  rightX: 260,
  frontZ: 220,
  floorY: -76,
  ceilingY: 230,
} as const;

/** Elevation and azimuth (from +x toward +z) of the direction in which sunlight travels. */
const SUN_ELEVATION = (33 * Math.PI) / 180;
const SUN_AZIMUTH = (32 * Math.PI) / 180;

/** Unit vector along which sunlight travels, from the window down to the desk. */
export const SUN_DIRECTION = new Vector3(
  Math.cos(SUN_ELEVATION) * Math.cos(SUN_AZIMUTH),
  -Math.sin(SUN_ELEVATION),
  Math.cos(SUN_ELEVATION) * Math.sin(SUN_AZIMUTH),
);

/**
 * The window opening, in the plane x = ROOM.leftX. It is placed so that the ray through the middle
 * of an open book also passes through the middle of a pane: the pages lie in clear light and the
 * glazing bars fall across the desk around them.
 */
export const WINDOW = (() => {
  const paneWidth = 37;
  const paneHeight = 35;
  const travel = ROOM.leftX / SUN_DIRECTION.x;
  const paneY = 3 + SUN_DIRECTION.y * travel;
  const paneZ = SUN_DIRECTION.z * travel;
  return {
    paneWidth,
    paneHeight,
    columns: 3,
    rows: 4,
    minZ: paneZ - 1.5 * paneWidth,
    maxZ: paneZ + 1.5 * paneWidth,
    minY: paneY - 2.5 * paneHeight,
    maxY: paneY + 1.5 * paneHeight,
    /** Width of a glazing bar. */
    bar: 3,
  } as const;
})();

/** Where the candlestick stands, how much the 35 cm model is reduced, and the foot of its flame. */
export const CANDLE = { x: 36, z: -27, scale: 0.87, wickY: 28.8 } as const;
