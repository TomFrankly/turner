import type { Pose } from '@turner/shelf';
import { MathUtils, Quaternion, Vector3 } from 'three';
import { FOLDER, TRAY } from './layout.ts';

/**
 * How folders stand in a drawer. Distances are measured from the inside of the drawer's face toward its back, cm.
 * A folder is described by where the crease at its foot is and where the top of its back is.
 */

/** Room at either end. */
const FIRST = 2.4;
const LAST = TRAY.length - 2.6;
/** An empty folder, with room for a thick notebook, and what each note adds, up to a full one. */
const EMPTY = 2;
const PER_NOTE = 0.3;
const FULL = 14;
/** How far the head of a folder is behind its foot, at rest. */
const REST = 2.4;
/** The furthest it is pushed forward or back to open a gap. */
const FORWARD = 8.5;
const BACKWARD = 6.5;

/** What a folder with a thick notebook in it takes up, however it is pressed. */
const THICK = 2.4;

/** Least distance from tab to tab at which what they say can be read, as three stand side by side. */
const LETTERED = 1.5;

/** Whether folders are so many that their tabs hide each other, unless they are parted somewhere. */
export const crowded = (pitches: readonly number[]): boolean => Math.min(...pitches) < 1.2;

export interface Stand {
  /** Creases of the folders. */
  feet: number[];
  /** Room that each folder takes up. */
  pitches: number[];
  /** Foot of the block that keeps the last folder from falling over. */
  block: number;
}

export function standFolders(counts: readonly number[]): Stand {
  const natural = counts.map((count) => EMPTY + PER_NOTE * Math.min(count, FULL));
  const sum = natural.reduce((a, b) => a + b, 0);
  const scale = Math.min(1, (LAST - FIRST) / Math.max(sum, 1));
  const pitches = natural.map((pitch) => pitch * scale);
  let at = FIRST;
  const feet = pitches.map((pitch) => (at += pitch));
  return { feet, pitches, block: at + 0.6 };
}

/**
 * Where the heads of the folders are. With a `gap`, those before it are pressed forward and the others back, as when a
 * thumb parts them: folder number `gap` is the first behind the gap. Folders never pass through each other, as both
 * feet and heads keep their order.
 */
export function headsOf({ feet, pitches }: Stand, gap: number | null = null): number[] {
  // Heads may be pressed together as far as the notebooks between them let them be, which stand half way to the front:
  // that is further away in a thick folder.
  const least = (i: number) =>
    Math.min(pitches[i]!, THICK + Math.max(0, (MOUTH / 2) * (pitches[i]! - pitches[i - 1]!)));
  const heads = feet.map((foot, i) => {
    if (gap === null) return foot + REST;
    if (i < gap) return Math.max(foot - FORWARD, FIRST - 1.6);
    const back = foot + BACKWARD;
    return crowded(pitches) ? Math.min(foot - 1.5 + (i - gap) * LETTERED, back) : back;
  });
  for (let i = 1; i < (gap ?? 0); i++) heads[i] = Math.max(heads[i]!, heads[i - 1]! + least(i));
  let furthest = LAST + 1.4;
  for (let i = heads.length - 1; i >= (gap ?? 0); i--) {
    heads[i] = Math.min(heads[i]!, furthest);
    furthest = heads[i]! - (i ? least(i) : 0);
  }
  return heads;
}

/** How far the front of a closed folder leans before its back, as a share of the room that the folder has. */
const MOUTH = 0.7;
/** Of the drawer's floor, above the foot of its face, cm. */
export const FOOT = TRAY.floor + 0.05;
/** How far a notebook may stand from the middle of its folder, cm. */
const ASIDE = 3;

export interface Leaning {
  /** From the inside of the face, cm. */
  foot: number;
  /** Radians. */
  lean: number;
}

/**
 * How the back of a folder stands (0), its front (1), or what is between them.
 *
 * @param headOf where the head of a folder is
 * @param open 0 to 1: how far its front lies against the folder before it, if that has been pushed away
 */
export function leaningOf(
  { feet, pitches }: Stand,
  headOf: (index: number) => number,
  index: number,
  share: number,
  open: number,
  swing = 0,
): Leaning {
  const pitch = pitches[index]!;
  let at = headOf(index);
  if (share > 0) {
    const closed = at - pitch * MOUTH;
    const wide = Math.min(closed, (index ? headOf(index - 1) : 0) + 1.2);
    const front = closed + (wide - closed) * open;
    at += (front - at) * share;
  }
  const foot = feet[index]! - share * Math.min(0.5, pitch * 0.4);
  const across = MathUtils.clamp((at + swing - foot) / FOLDER.back, -0.7, 0.7);
  return { foot, lean: Math.asin(across) };
}

/** Notebooks of a folder that have a place in it. Behind them is no room at the crease. */
export const PLACES = 1;
/** Where they stand between the back of the folder and its front. */
export const MIDDLE = 0.5;

const X = new Vector3(1, 0, 0);
const TO_READER = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2);

/**
 * Where a notebook is in a folder that leans, in the frame of `DrawerContents` and a standing book's axes.
 *
 * @param wobble 0 to 1, so that they do not stand all in line
 */
export function homeAt({ foot, lean }: Leaning, wobble: number, out: Pose): Pose {
  out.quaternion.setFromAxisAngle(X, -lean);
  out.position
    .set((2 * wobble - 1) * ASIDE, 0.1 + 0.9 * ((wobble * 7) % 1), 0)
    .applyQuaternion(out.quaternion);
  out.position.y += FOOT;
  out.position.z -= foot;
  out.quaternion.multiply(TO_READER);
  return out;
}
