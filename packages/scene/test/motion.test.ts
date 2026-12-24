import { Euler, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../src/AdaptiveResolution.ts';
import { CameraRig } from '../src/CameraRig.ts';
import { Spring } from '../src/spring.ts';

describe('Spring', () => {
  it('arrives without overshooting, whatever the frame rate', () => {
    for (const dt of [1 / 240, 1 / 60, 0.1, 1]) {
      const spring = new Spring(0, 10);
      let peak = 0;
      for (let t = 0; t < 3; t += dt) peak = Math.max(peak, spring.step(dt, 4));
      expect(peak).toBeLessThanOrEqual(10);
      expect(spring.value).toBeGreaterThan(9.99);
    }
  });
});

describe('AdaptiveResolution', () => {
  const feed = (resolution: AdaptiveResolution, ms: number, frames: number): void => {
    for (let i = 0; i < frames; i++) resolution.sample(ms);
  };

  it('drops on sustained slow frames, down to its floor', () => {
    const resolution = new AdaptiveResolution(1, 0.5, 1);
    feed(resolution, 40, 45);
    expect(resolution.ratio).toBeLessThan(0.8);
    feed(resolution, 40, 450);
    expect(resolution.ratio).toBe(0.5);
  });

  it('ignores isolated hitches and pauses', () => {
    const resolution = new AdaptiveResolution(1, 0.5, 1);
    for (let i = 0; i < 300; i++) resolution.sample(i % 10 === 0 ? 120 : 16);
    feed(resolution, 5000, 100);
    expect(resolution.ratio).toBe(1);
  });

  it('recovers when frames are fast, and backs off if that proves too much', () => {
    // A machine that can sustain 0.8 but no more.
    const resolution = new AdaptiveResolution(1, 0.5, 1);
    const changesIn = (seconds: number): number => {
      let changes = 0;
      for (let i = 0; i < 60 * seconds; i++) {
        if (resolution.sample(resolution.ratio > 0.8 ? 26 : 16.6)) changes++;
      }
      return changes;
    };
    const early = changesIn(120);
    changesIn(240);
    const late = changesIn(120);
    expect(late).toBeLessThan(early / 2);
    expect(resolution.ratio).toBeGreaterThan(0.6);
  });
});

describe('CameraRig', () => {
  const elsewhere = () => ({
    position: new Vector3(80, 120, 200),
    quaternion: new Quaternion().setFromEuler(new Euler(-0.2, 0.5, 0)),
    fov: 31,
  });
  const pictured = (camera: PerspectiveCamera) => [
    ...camera.position.toArray(),
    ...camera.quaternion.toArray(),
    camera.fov,
  ];

  it('takes over from another camera, and hands back to it, without a jump', () => {
    const camera = new PerspectiveCamera(40, 1.6);
    const rig = new CameraRig(camera);
    rig.setView('desk', true);
    const pose = elsewhere();
    const there = [...pose.position.toArray(), ...pose.quaternion.toArray(), pose.fov];

    rig.arriveFrom(pose, 1);
    rig.update(1 / 60);
    expect(pictured(camera)).toEqual(there);
    let before = camera.position.clone();
    let furthest = 0;
    const run = (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 60) {
        rig.update(1 / 60);
        furthest = Math.max(furthest, camera.position.distanceTo(before));
        before = camera.position.clone();
      }
    };
    run(1.2);
    const own = new PerspectiveCamera(40, 1.6);
    const reference = new CameraRig(own);
    reference.setView('desk', true);
    reference.update(0);
    // Breathing keeps the two a hair apart.
    expect(camera.position.distanceTo(own.position)).toBeLessThan(1);

    rig.leaveTo(pose, 1);
    run(1.2);
    expect(pictured(camera)).toEqual(there);
    // Smootherstep peaks at 1.875 times the mean speed.
    const distance = own.position.distanceTo(pose.position);
    expect(furthest).toBeLessThan((distance * 1.95) / 60 + 0.1);
  });

  it('comes to rest while the hand is busy, whatever the pointer does', () => {
    const camera = new PerspectiveCamera(40, 1.6);
    const rig = new CameraRig(camera);
    rig.setView('desk', true);
    for (let i = 0; i < 60; i++) rig.update(1 / 60);
    rig.intent = true;
    for (let i = 0; i < 90; i++) rig.update(1 / 60);
    const before = camera.position.clone();
    rig.glance(1, 1);
    for (let i = 0; i < 60; i++) rig.update(1 / 60);
    expect(camera.position.distanceTo(before)).toBeLessThan(0.01);
  });
});
