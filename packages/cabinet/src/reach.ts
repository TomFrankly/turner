import type { BookSize } from '@turner/core';
import { Spring } from '@turner/scene';
import type { Pose } from '@turner/shelf';
import { Quaternion, Vector3 } from 'three';
import { apart, solidOf } from './clearance.ts';
import type { FanPlace } from './fan.ts';

// Where notebooks are between the fan and the hand. Poses have a standing book's axes, in the frame of the cabinets.

const UP = new Vector3(0, 1, 0);
const TO_READER = new Vector3(0, 0, 1);
/** Turns the front of a standing book, which looks along x, to the reader. */
export const FACING = new Quaternion().setFromAxisAngle(UP, -Math.PI / 2);
const quaternion = new Quaternion();
const back = new Quaternion();
const start = new Vector3();
const end = new Vector3();

/** Goes from 0 to 1, and starts and ends without a jerk. */
const smoother = (t: number): number => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * s * (s * (6 * s - 15) + 10);
};

/**
 * A notebook in the fan.
 *
 * @param frame the plane of the fan, see `fanFrame`
 * @param drawn 0 in its row, 1 drawn up out of it
 */
export function fanPose(
  place: FanPlace,
  frame: Pose,
  drawn: number,
  height: number,
  out: Pose,
): Pose {
  out.quaternion
    .setFromAxisAngle(TO_READER, place.roll)
    .multiply(FACING)
    .premultiply(frame.quaternion);
  out.position
    .set(place.x, place.y + drawn * place.lift, place.z + drawn * place.nearer)
    .applyQuaternion(frame.quaternion)
    .add(frame.position)
    .sub(end.set(0, height / 2, 0).applyQuaternion(out.quaternion));
  return out;
}

// The way to the hand: up out of the row, away from the others, and aside to where it is held. Stages overlap where
// there is room. The way back is the same.

/** Seconds from a row to the hand, and back. */
const TAKE = 0.86;
const RETURN = 0.72;
/** Shares of the way: until when it goes up, and from when to when it goes away and aside. */
const UPWARD = 0.24;
const AWAY = [0.19, 0.78] as const;
const ASIDE = [0.4, 1] as const;
/** How fast others go down that are in the way, as the frequency of a spring, 1/s. */
const HURRY = 20;

/** The part of a movement that runs from one share of it to another. */
export const during = (share: number, [from, to]: readonly [number, number]): number =>
  smoother((share - from) / (to - from));

/** @param drawn how far it is drawn up already @param share 0 in its row, 1 in the hand */
export function handPose(
  place: FanPlace,
  frame: Pose,
  drawn: number,
  hand: Pose,
  share: number,
  height: number,
  out: Pose,
): Pose {
  const up = Math.sin((Math.PI / 2) * Math.min(1, share / UPWARD)) ** 2;
  fanPose(place, frame, Math.max(drawn, up), height, out);
  const away = during(share, AWAY);
  const aside = during(share, ASIDE);
  back.copy(frame.quaternion).invert();
  start.copy(out.position).applyQuaternion(back);
  end.copy(hand.position).applyQuaternion(back);
  out.position
    .set(
      start.x + (end.x - start.x) * aside,
      start.y + (end.y - start.y) * aside,
      start.z + (end.z - start.z) * away,
    )
    .applyQuaternion(frame.quaternion);
  out.quaternion.slerp(hand.quaternion, aside);
  return out;
}

/** A notebook of a fan, as far as others must mind it. */
export interface Mover {
  place: FanPlace;
  size: BookSize;
  drawn: Spring;
  /** Where it is to be held, if it is out of its row or about to be. */
  hand: {
    at: Pose;
    share: number;
    /** To the hand, back, or neither. */
    way: 1 | 0 | -1;
    /** Whether it is wanted in the hand. */
    out: boolean;
  } | null;
}

/** Moves a notebook on by `dt` seconds. */
export function advance({ drawn, hand }: Mover, dt: number): void {
  if (hand?.way) {
    const share = hand.share + (hand.way > 0 ? dt / TAKE : -dt / RETURN);
    hand.share = Math.min(1, Math.max(0, share));
  }
  drawn.goal = hand && hand.way > 0 ? 1 : 0;
  if (drawn.value === drawn.goal && !drawn.velocity) return;
  drawn.step(dt, HURRY);
  if (Math.abs(drawn.value - drawn.goal) < 0.003 && Math.abs(drawn.velocity) < 0.02) drawn.snap();
}

/** Air that is kept between two that move, cm, and how often it is looked at, s. */
const AIR = 0.4;
const STEP = 1 / 60;

const copy = ({ place, size, drawn, hand }: Mover): Mover => {
  const spring = new Spring(drawn.value, drawn.goal);
  spring.velocity = drawn.velocity;
  return { place, size, drawn: spring, hand: hand && { ...hand } };
};

/** Where on the way to the hand one is that has been drawn up by the pointer. */
const startOf = (drawn: number): number =>
  Math.min(AWAY[0], (UPWARD * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, drawn))))) / Math.PI);

/**
 * Lets notebooks set off for the hand or for their rows, or turn round, as soon as their whole way is clear of all
 * that move meanwhile. Until then one waits in its row or in the hand, or goes on as before.
 */
export function direct(movers: readonly Mover[], frame: Pose): void {
  const wishes = movers.filter(({ hand }) => hand && hand.way !== (hand.out ? 1 : -1));
  // Those that come back make room.
  wishes.sort((a, b) => Number(a.hand!.out) - Number(b.hand!.out));
  for (const one of wishes) {
    const hand = one.hand!;
    if (hand.share === (hand.out ? 1 : 0)) {
      hand.way = 0;
      continue;
    }
    const share = hand.share || startOf(one.drawn.value);
    const wish = { ...one, hand: { ...hand, share, way: hand.out ? 1 : -1 } } satisfies Mover;
    const others = movers.filter((other) => other !== one);
    const waits = others.some(({ hand: its }) => its && !its.out && !its.way && its.share > 0);
    if ((hand.out && waits) || !isClear(wish, others, frame)) continue;
    Object.assign(hand, wish.hand);
  }
}

const moves = ({ hand, drawn }: Mover): boolean =>
  hand?.way ? hand.share !== (hand.way > 0 ? 1 : 0) : drawn.value > 0 || drawn.velocity !== 0;

const at: Pose = { position: new Vector3(), quaternion: new Quaternion() };

/** Where a notebook is, unless it has not left its folder. */
export function moverPose({ place, size, drawn, hand }: Mover, frame: Pose, out: Pose): Pose {
  if (hand) return handPose(place, frame, drawn.value, hand.at, hand.share, size.height, out);
  return fanPose(place, frame, drawn.value, size.height, out);
}

function isClear(one: Mover, others: readonly Mover[], frame: Pose): boolean {
  const mine = copy(one);
  // Nothing on its way touches one that rests in its row, and one in the hand is somebody else's concern.
  const theirs = others.filter(moves).map(copy);
  if (!theirs.length) return true;
  while (moves(mine)) {
    const box = solidOf(moverPose(mine, frame, at), mine.size);
    for (const other of theirs)
      if (!apart(box, solidOf(moverPose(other, frame, at), other.size), AIR)) return false;
    advance(mine, STEP);
    for (const other of theirs) advance(other, STEP);
  }
  return true;
}
