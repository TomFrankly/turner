import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { MathUtils, Quaternion, Vector3 } from 'three';
import { apart, type Solid, solidOf } from './clearance.ts';
import { PLACES } from './leaning.ts';
import { during } from './spots.ts';

// The way of notebooks from their folder to where they are flicked through. All of them follow one clock, which also runs backwards: what is
// clear at every moment of the opening is clear while the folder closes, and however often it changes its mind.

/** Seconds that one notebook takes. */
export const FLIGHT = 0.7;
/**
 * Shares of the way: until when it goes up, and from when to when it turns and goes further up, aside, and forward.
 * It goes aside late enough not to brush the other pile in the folder.
 */
const UPWARD = 0.5;
const ACROSS = [0.27, 0.75] as const;
const ASIDE = [0.42, 0.78] as const;
const FORWARD = [0.4, 1] as const;
/** How far it is drawn up, so that the next can follow, cm. */
const HIGH = 28;
/** How much of the distance to its place it is kept higher by meanwhile, so as to pass over those before it. */
const KEEP = 0.35;
/** Air that is kept between two of them, cm: less than there is between them at their places. */
const AIR = 0.15;
const STEP = 1 / 150;
const steps = Math.round(FLIGHT / STEP);
/** In how many steps one comes out from behind the one before it, and all of them together. */
const RIPPLE = { least: 6, most: 24, all: 66 };
/** An opening of this many notebooks, and what each more adds, s. */
const PACE = { least: 0.95, each: 0.04, most: 2.1 };

const start = new Vector3();
const end = new Vector3();
const back = new Quaternion();

/**
 * Where one stands that is hidden by the one before it: in its own plane, but on the line on which the reader sees that.
 *
 * @param there its place in the open, in a plane that is upright and faces +z @param before the place of that one
 */
export function cover(there: Pose, before: Pose, eye: Vector3, out: Pose): Pose {
  const { position } = out;
  position.copy(before.position).sub(eye);
  position.multiplyScalar((there.position.z - eye.z) / position.z).add(eye);
  out.quaternion.copy(there.quaternion);
  return out;
}

/**
 * First up out of the folder, then to its place behind those that are there already, and last forward. One that has no
 * place in front in its folder follows: it comes out from behind the one before it.
 *
 * @param home in the folder, or behind the one before it if it follows @param there its place in the open
 * @param frame the plane of these @param t 0 in the folder, 1 there @param out neither `home` nor `there`
 * @param seen for one that follows: from when it may be seen, as `t`. Until then it only waits.
 */
export function flightPose(
  home: Pose,
  there: Pose,
  frame: Pose,
  t: number,
  out: Pose,
  seen?: number,
): Pose {
  if (seen !== undefined) {
    // Evenly, as the next comes on at once.
    const share = MathUtils.clamp((t - seen) / (1 - seen), 0, 1);
    out.quaternion.copy(home.quaternion).slerp(there.quaternion, share);
    out.position.lerpVectors(home.position, there.position, share);
    return out;
  }
  const high = HIGH * Math.sin((Math.PI / 2) * Math.min(1, t / UPWARD)) ** 2;
  const across = during(t, ACROSS);
  const aside = during(t, ASIDE);
  const forward = during(t, FORWARD);
  back.copy(frame.quaternion).invert();
  start.set(0, high, 0).applyQuaternion(home.quaternion).add(home.position).applyQuaternion(back);
  end.copy(there.position).applyQuaternion(back);
  out.quaternion.copy(home.quaternion).slerp(there.quaternion, across);
  out.position
    .set(
      start.x + (end.x - start.x) * aside,
      start.y + (end.y - start.y) * across + (end.z - start.z) * across * (1 - forward) * KEEP,
      start.z + (end.z - start.z) * forward,
    )
    .applyQuaternion(frame.quaternion);
  return out;
}

export interface Traveller {
  home: Pose;
  /** It has no place in front in its folder. */
  follows?: boolean;
  there: Pose;
  size: BookSize;
}

export interface Departures {
  /** When each sets off by the clock, s. */
  starts: number[];
  /** From which share of their way those that follow may be seen. */
  seen: number;
  /** When the last has arrived, s. */
  end: number;
  /** How fast the clock runs, so that a full folder does not take for ever. */
  rate: number;
  /** Where each is at every step of its way. */
  ways: Solid[][];
}

/**
 * Has each notebook set off as early as those that left before it let it through.
 *
 * @param travellers in the order in which they leave
 * @param frame the plane in which they stand
 * @param before if they are on their way already, when they set off
 */
export function departures(
  travellers: readonly Traveller[],
  frame: Pose,
  before?: Departures,
): Departures {
  const at: Pose = { position: new Vector3(), quaternion: new Quaternion() };
  const { least, most, all } = RIPPLE;
  const ripple = MathUtils.clamp(Math.round(all / travellers.length), least, most);
  const seen = 1 - ripple / steps;
  const ways = travellers.map(({ home, there, size, follows }): Solid[] =>
    Array.from({ length: steps + 1 }, (_, i) =>
      solidOf(flightPose(home, there, frame, i / steps, at, follows ? seen : undefined), size),
    ),
  );
  if (before) return { ...before, ways, seen };
  const starts: number[] = [];
  for (const [j, way] of ways.entries()) {
    const { follows } = travellers[j]!;
    const from = follows ? steps - ripple : 0;
    const collides = (start: number) => {
      for (let i = j - 1; i >= 0; i--)
        for (let step = from; step <= steps; step++) {
          const its = Math.min(steps, step + start - starts[i]!);
          if (!apart(way[step]!, ways[i]![its]!, AIR)) return true;
        }
      return false;
    };
    // One that follows does not come out before that behind which it waits has arrived.
    let start = j ? starts[j - 1]! + (follows ? ripple : 0) : 0;
    const last = start + steps;
    while (start < last && collides(start)) start++;
    starts.push(start);
  }
  const end = ((starts.at(-1) ?? 0) + steps) * STEP;
  const wished = Math.min(PACE.most, PACE.least + PACE.each * travellers.length);
  return {
    starts: starts.map((start) => start * STEP),
    seen,
    end,
    rate: Math.max(1, end / wished),
    ways,
  };
}

/** The notebooks of one folder among those of others. */
export interface Party {
  departures: Departures;
  /** 0 while they are in the folder, `departures.end` once all are there, s. */
  clock: number;
  /** Which way the clock runs, */
  way: 1 | 0 | -1;
  /** which way it is to run, */
  wish: 1 | -1;
  /** and in how long it is let, s. */
  wait: number;
}

/** Moves a clock on. */
export function tick(party: Party, dt: number): void {
  const before = Math.min(dt, party.wait);
  run(party, before);
  party.wait -= before;
  if (party.wait > 0) return;
  party.way = party.wish;
  run(party, dt - before);
}

function run(party: Party, dt: number): void {
  const { rate, end } = party.departures;
  party.clock = Math.min(end, Math.max(0, party.clock + party.way * rate * dt));
}

/** How long a clock runs yet, s. */
function left({ departures: { rate, end }, clock, way, wish, wait }: Party): number {
  const at = (time: number, to: number) => (to > 0 ? end - time : to < 0 ? time : 0) / rate;
  if (wait === Infinity) return at(clock, way);
  return wait + at(Math.min(end, Math.max(0, clock + way * rate * wait)), wish);
}

/** Between notebooks of different folders: steps in which they are compared, s, and air that is kept, cm. */
const LOOK = 1 / 100;
const AIR_BETWEEN = 0.45;
/** Steps in which a later start is tried, s. */
const LATER = 1 / 30;
/** The switch from one folder to another is hurried up to this, so as to last no longer than an opening. */
const HURRY = 2.4;

function solidIn(
  { departures: { starts, ways, seen } }: Party,
  j: number,
  clock: number,
): Solid | null {
  const step = Math.round((clock - starts[j]!) / STEP);
  if (j >= PLACES && step < steps * seen) return null;
  return ways[j]![Math.min(steps, Math.max(0, step))]!;
}

/** Finds two notebooks of different folders that would meet. */
function meeting(a: Party, b: Party, only?: readonly [number, number]): [number, number] | null {
  const [one, other] = [{ ...a }, { ...b }];
  const last = Math.max(left(a), left(b));
  for (let time = 0; time <= last + LOOK; time += LOOK) {
    for (let i = only?.[0] ?? 0; i < (only ? only[0] + 1 : a.departures.ways.length); i++) {
      const solid = solidIn(one, i, one.clock);
      if (!solid) continue;
      for (let j = only?.[1] ?? 0; j < (only ? only[1] + 1 : b.departures.ways.length); j++) {
        const its = solidIn(other, j, other.clock);
        if (its && !apart(solid, its, AIR_BETWEEN)) return [i, j];
      }
    }
    tick(one, LOOK);
    tick(other, LOOK);
  }
  return null;
}

/**
 * Chooses where the thumb parts a drawer while folders open and close: before the foremost of them, as those behind the
 * thumb lean back, like those that are flicked through. Drawn out of one that leans forward, notebooks would come up in front of those that
 * are out already. It stays where it is while notebooks are in the air, which must find their folder where it
 * was; a folder further to the front waits meanwhile.
 *
 * @returns the folder behind the gap, and those that may move
 */
export function thumb<T extends Party & { folder: number }>(
  parties: readonly T[],
  gap: number | null,
): { gap: number; free: T[] } {
  const air = parties.some(({ clock, departures: { end } }) => clock > 0 && clock < end);
  if (gap === null || !air)
    return { gap: Math.min(...parties.map(({ folder }) => folder)), free: [...parties] };
  return { gap, free: parties.filter(({ clock, folder }) => clock > 0 || folder >= gap) };
}

/**
 * Has every party turn to where it wishes to go as soon as its whole way is clear of all others; until then it goes on
 * as before, which is known to be clear. One that finds no such moment is left with an infinite `wait`, to be arranged
 * anew.
 *
 * @returns how much faster than usual all clocks are to run
 */
export function arrange(parties: readonly Party[]): number {
  const turning = parties.filter(({ way, wish }) => way !== wish);
  // Those that go back make room.
  turning.sort((a, b) => a.wish - b.wish);
  // All at once, as when a switch is taken back.
  for (const party of parties) party.wait = 0;
  const clear = parties.every((a, i) => parties.slice(i + 1).every((b) => !meeting(a, b)));
  if (!clear) {
    for (const party of turning) party.wait = Infinity;
    for (const party of turning) {
      const others = parties.filter((other) => other !== party);
      const latest = Math.max(...others.map(left));
      let hit: { other: Party; pair: [number, number] } | null = null;
      for (party.wait = 0; party.wait < latest; party.wait += LATER) {
        // What was in the way is likely to be so still.
        if (hit && meeting(party, hit.other, hit.pair)) continue;
        hit = null;
        for (const other of others) {
          const pair = meeting(party, other);
          if (pair) hit = { other, pair };
          if (pair) break;
        }
        if (!hit) break;
      }
      if (hit) party.wait = Infinity;
    }
  }
  const opening = parties.find(({ wish }) => wish > 0);
  if (!opening) return parties.length > 1 ? HURRY : 1.5;
  const { end, rate } = opening.departures;
  return Math.min(HURRY, Math.max(1, (left(opening) * rate) / end));
}
