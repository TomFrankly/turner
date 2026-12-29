import type { BookSize } from '@turner/core';
import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';
import { apart, type Solid, solidOf } from './clearance.ts';
import { PLACES } from './leaning.ts';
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
const ACROSS = [0.27, 0.75] as const;
const ASIDE = [0.42, 0.78] as const;
const FORWARD = [0.45, 1] as const;
/** How far it is drawn up, so that the next can follow, cm. */
const HIGH = 25;
/** How much of its distance behind its row it is kept higher by meanwhile, so as to pass over the rows before that. */
const KEEP = 0.35;
/** Air that is kept between two of them, cm: more than they move toward each other in a step. */
const AIR = 0.4;
const STEP = 1 / 150;
const steps = Math.round(FLIGHT / STEP);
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
      start.y + (end.y - start.y) * across + (end.z - start.z) * across * (1 - forward) * KEEP,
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
  /** Where each is at every step of its way. */
  ways: Solid[][];
}

/**
 * Has each notebook set off as early as those that left before it let it through.
 *
 * @param travellers in the order in which they leave
 * @param frame the plane of the fan
 * @param before if they are on their way already, when they set off
 */
export function departures(
  travellers: readonly Traveller[],
  frame: Pose,
  before?: Departures,
): Departures {
  const at: Pose = { position: new Vector3(), quaternion: new Quaternion() };
  const ways = travellers.map(({ home, fan, size }): Solid[] =>
    Array.from({ length: steps + 1 }, (_, i) =>
      solidOf(flightPose(home, fan, frame, i / steps, at), size),
    ),
  );
  if (before) return { ...before, ways };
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
  return {
    starts: starts.map((start) => start * STEP),
    end,
    rate: Math.max(1, end / wished),
    ways,
  };
}

/** The notebooks of one folder among those of others. */
export interface Party {
  departures: Departures;
  /** 0 while they are in the folder, `departures.end` once all are in the fan, s. */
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

function solidIn({ departures: { starts, ways } }: Party, j: number, clock: number): Solid | null {
  const step = Math.round((clock - starts[j]!) / STEP);
  // The others are not there until these have left.
  if (step <= 0 && j >= PLACES) return null;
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
 * thumb lean back, like the fan. Drawn out of one that leans forward, notebooks would come up in front of those that
 * are in the fan already. It stays where it is while notebooks are in the air, which must find their folder where it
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
