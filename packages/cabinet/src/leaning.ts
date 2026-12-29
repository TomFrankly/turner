import { TRAY } from './layout.ts';

/**
 * How folders stand in a drawer. Distances are measured from the inside of the drawer's face toward its back, cm.
 * A folder is described by where the crease at its foot is and where the top of its back is.
 */

/** Room at either end. */
const FIRST = 2.4;
const LAST = TRAY.length - 2.6;
/** An empty folder, and what each note adds, up to a full one. */
const EMPTY = 1.5;
const PER_NOTE = 0.3;
const FULL = 14;
/** How far the head of a folder is behind its foot, at rest. */
const REST = 2.4;
/** The furthest it is pushed forward or back to open a gap. */
const FORWARD = 8.5;
const BACKWARD = 6.5;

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
  const last = feet.length - 1;
  const tight = Math.min(0.55, 0.45 * Math.min(...pitches, 9));
  const furthest = LAST + 1.4;
  return feet.map((foot, i) => {
    const rest = Math.min(foot + REST, furthest - (last - i) * tight);
    if (gap === null) return rest;
    if (i >= gap && crowded(pitches)) {
      const spread = foot - 1.5 + (i - gap) * LETTERED;
      return Math.min(spread, foot + BACKWARD, furthest - (last - i) * tight);
    }
    if (i < gap) return Math.max(foot - FORWARD, FIRST - 1.6 + i * tight);
    return Math.min(foot + BACKWARD, furthest - (last - i) * tight);
  });
}
