import type { BookcasePlacement, BookcaseSpec } from '@turner/core';

/**
 * `wall`: side by side. `facing`: rows that face each other across aisles, back to back with the next.
 * `alcove`: a wall with double-sided wings standing out from it, which divide it into bays.
 */
export type RoomLayout = 'wall' | 'facing' | 'alcove';

type Place = Pick<BookcasePlacement, 'x' | 'z' | 'rotation'>;

/** Between bookcases side by side or back to back. */
const JOINT = 1;
/** Room for two people to pass, and for a camera to take in a whole bookcase. */
const AISLE = 220;
const BAY_CASES = 3;
const WING_CASES = 2;

/**
 * Positions in reading order: walking along with the shelves on one side, each bookcase follows the last, round
 * the ends of rows and wings. The first stands at the origin and faces +z.
 */
export function placeBookcases(count: number, spec: BookcaseSpec, layout: RoomLayout): Place[] {
  const pitch = spec.shelfWidth + 2 * spec.board + JOINT;
  const at = { wall, facing, alcove }[layout](pitch, spec.shelfDepth, count);
  return Array.from({ length: count }, (_, i) => at(i));
}

type Locate = (index: number) => Place;

const wall = (pitch: number): Locate => {
  return (i) => ({ x: i * pitch, z: 0, rotation: 0 });
};

const facing = (pitch: number, depth: number, count: number): Locate => {
  // Few distinct lengths, so that a growing library seldom has to be rebuilt.
  const perRow = count <= 12 ? 4 : count <= 32 ? 6 : count <= 72 ? 9 : 12;
  return (i) => {
    const row = Math.floor(i / perRow);
    const along = i % perRow;
    const pair = Math.floor(row / 2) * (2 * depth + AISLE + JOINT);
    return row % 2 === 0
      ? { x: along * pitch, z: pair, rotation: 0 }
      : { x: (perRow - 1 - along) * pitch, z: pair + 2 * depth + AISLE, rotation: Math.PI };
  };
};

const alcove = (pitch: number, depth: number): Locate => {
  const perBay = BAY_CASES + 2 * WING_CASES;
  const bayWidth = BAY_CASES * pitch + 2 * depth + JOINT;
  return (i) => {
    const bay = Math.floor(i / perBay) * bayWidth;
    const step = i % perBay;
    if (step < BAY_CASES) return { x: bay + step * pitch, z: 0, rotation: 0 };
    // Out along the near side of the wing, then back along its far side. Wings begin clear of the wall's shelves.
    const near = step < BAY_CASES + WING_CASES;
    const out = near ? step - BAY_CASES : perBay - 1 - step;
    const back = bay + (BAY_CASES - 0.5) * pitch + depth;
    return {
      x: near ? back : back + JOINT,
      z: depth + JOINT + (out + 0.5) * pitch,
      rotation: near ? -Math.PI / 2 : Math.PI / 2,
    };
  };
};
