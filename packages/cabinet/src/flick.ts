import type { Pose } from '@turner/shelf';
import { MathUtils, Quaternion, Vector3 } from 'three';
import { faceFoot, FOLDER, type Slot } from './layout.ts';
import { LARGEST } from './notes.ts';
import type { Spot } from './spots.ts';

// The notebooks of a folder one behind the other, as records in a crate: they rise a little above it, and the reader
// tips them forward one at a time.

/** How many are drawn behind the one in front, and tipped before it. Others are hidden by these. */
export const BEHIND = 11;
const TIPPED = 5;
/** From one to the next, cm. */
const STEP = LARGEST.thickness + 0.45;
/** What shows of the next above one, until they are too far off to tell. */
const STAIR = 0.85;
const STAIRS = 9;
/** Leaning back, and lying before the others, radians. */
const BACK = -MathUtils.degToRad(13);
const DOWN = MathUtils.degToRad(84);
/** How far the one in front is drawn up, and any other under the pointer, cm. */
const FRONT = 2;
const RAISED = 2.5;

const { smoothstep } = MathUtils;
const wobble = (i: number) => 2 * ((i * 0.618 + 0.31) % 1) - 1;

/** Those that are drawn: from the first to before the second. */
export const flickRange = (count: number, focus: number): [number, number] => [
  Math.max(0, Math.ceil(focus - TIPPED)),
  Math.min(count, Math.floor(focus + BEHIND) + 1),
];

/**
 * @param i of the notebook, from the front @param focus of the one that is looked at; between two while one is tipped
 * @param raised 0 to 1 under the pointer
 */
export function flickSpot(i: number, focus: number, raised: number, out: Spot): Spot {
  const d = i - focus;
  const front = FRONT * (1 - Math.min(1, Math.abs(d)));
  const half = LARGEST.height / 2;
  const own = wobble(i);
  if (d >= 0) {
    const steps = d + 0.8 * smoothstep(d, 0, 1);
    out.lean = BACK;
    out.x = own * 0.25;
    out.y = STAIR * Math.min(d, STAIRS) + front + raised * RAISED * smoothstep(d, 0, 0.5);
    out.z = -steps * STEP;
    out.roll = own * 0.008;
  } else {
    const down = smoothstep(-d, 0, 1);
    out.lean = BACK + (DOWN - BACK) * down;
    out.x = own * (0.25 + 0.35 * down);
    out.y = front + 0.2 * down + d * (LARGEST.thickness + 0.05);
    out.z = 1.5 * down;
    out.roll = own * 0.008 * (1 - down);
  }
  out.y += Math.cos(out.lean) * half;
  out.z += Math.sin(out.lean) * half;
  return out;
}

/**
 * How far they stand to the right of the middle of the drawer, cm: tabs at the left and in the middle of folders are in
 * sight then, and there is card of every folder to be hit.
 */
export const BESIDE = 11;

/** The plane in which they stand: over their folder. @param foot of that folder, from the inside of the drawer's face */
export const flickFrame = (slot: Slot, foot: number, out: number): Pose => ({
  position: new Vector3(
    slot.x + BESIDE,
    faceFoot(slot.row) + FOLDER.back + FOLDER.tab + 5,
    out - foot + 11,
  ),
  quaternion: new Quaternion(),
});
