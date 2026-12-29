import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';
import { apart, type Solid, solidOf } from './clearance.ts';
import { during } from './reach.ts';

// The way of notebooks from their folder to the fan. All of them follow one clock, which also runs backwards: what is
// clear at every moment of the opening is clear while the folder closes, and however often it changes its mind.

/** Seconds that one notebook takes. */
export const FLIGHT = 0.7;
/**
 * Shares of the way: until when it goes up, and from when to when it turns and goes further up, aside, and forward.
 * It goes aside late enough not to brush the other pile in the folder.
 */
const UPWARD = 0.5;
const ACROSS = [0.2, 0.75] as const;
const ASIDE = [0.42, 0.78] as const;
const FORWARD = [0.45, 1] as const;
/** How far it is drawn up, so that the next can follow, cm. */
const HIGH = 25;
/** Air that is kept between two of them, cm: more than they move toward each other in a step. */
const AIR = 0.5;
const STEP = 1 / 150;
/** An opening of this many notebooks, and what each more adds, s. */
const PACE = { least: 0.95, each: 0.04, most: 2.1 };

const start = new Vector3();
const end = new Vector3();
const back = new Quaternion();

/**
 * First up out of the folder, then to its place behind those that are there already, and last forward into its row.
 *
 * @param frame the plane of the fan @param t 0 in the folder, 1 in the fan @param out may be neither of them
 */
export function flightPose(home: Pose, fan: Pose, frame: Pose, t: number, out: Pose): Pose {
  const high = HIGH * Math.sin((Math.PI / 2) * Math.min(1, t / UPWARD)) ** 2;
  const across = during(t, ACROSS);
  const aside = during(t, ASIDE);
  const forward = during(t, FORWARD);
  back.copy(frame.quaternion).invert();
  start.set(0, high, 0).applyQuaternion(home.quaternion).add(home.position).applyQuaternion(back);
  end.copy(fan.position).applyQuaternion(back);
  out.quaternion.copy(home.quaternion).slerp(fan.quaternion, across);
  out.position
    .set(
      start.x + (end.x - start.x) * aside,
      start.y + (end.y - start.y) * across,
      start.z + (end.z - start.z) * forward,
    )
    .applyQuaternion(frame.quaternion);
  return out;
}

export interface Traveller {
  home: Pose;
  fan: Pose;
  size: BookSize;
}

export interface Departures {
  /** When each sets off by the clock, s. */
  starts: number[];
  /** When the last has arrived, s. */
  end: number;
  /** How fast the clock runs, so that a full folder does not take for ever. */
  rate: number;
}

/**
 * Has each notebook set off as early as those that left before it let it through.
 *
 * @param travellers in the order in which they leave
 * @param frame the plane of the fan
 */
export function departures(travellers: readonly Traveller[], frame: Pose): Departures {
  const steps = Math.round(FLIGHT / STEP);
  const at: Pose = { position: new Vector3(), quaternion: new Quaternion() };
  const ways = travellers.map(({ home, fan, size }): Solid[] =>
    Array.from({ length: steps + 1 }, (_, i) =>
      solidOf(flightPose(home, fan, frame, i / steps, at), size),
    ),
  );
  const starts: number[] = [];
  for (const [j, way] of ways.entries()) {
    const collides = (start: number) => {
      for (let i = j - 1; i >= 0; i--)
        for (let step = 0; step <= steps; step++) {
          const its = Math.min(steps, step + start - starts[i]!);
          if (!apart(way[step]!, ways[i]![its]!, AIR)) return true;
        }
      return false;
    };
    let start = j ? starts[j - 1]! : 0;
    const last = start + steps;
    while (start < last && collides(start)) start++;
    starts.push(start);
  }
  const end = ((starts.at(-1) ?? 0) + steps) * STEP;
  const wished = Math.min(PACE.most, PACE.least + PACE.each * travellers.length);
  return { starts: starts.map((start) => start * STEP), end, rate: Math.max(1, end / wished) };
}
