import type { Pose } from '@turner/shelf';
import { Group, SpotLight, type Vector3 } from 'three';

/**
 * From the middle of an open folder to the lamp in the plane of the folder: on the right, out of the picture. It is
 * behind the folder where the list is beside the pile, but not where it is below, as the pile would cast its shadow on it.
 */
export const LAMP_AT = {
  beside: { x: 46, y: 52, z: 105 },
  below: { x: 68, y: 4, z: 105 },
} as const;
/** Candela at this scale. */
const INTENSITY = 42_000;

/** Lights an open folder where no lamp is lent for it. */
export class FolderLight extends Group {
  private readonly lamp = new SpotLight('#ffe2b8', 0, 0, 0.62, 0.8);

  constructor() {
    super();
    const { lamp } = this;
    const { shadow } = lamp;
    lamp.castShadow = true;
    shadow.autoUpdate = false;
    shadow.mapSize.set(1024, 1024);
    shadow.camera.near = 30;
    shadow.camera.far = 220;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.05;
    shadow.radius = 5;
    this.add(lamp, lamp.target);
  }

  /** @param from in the frame of the cabinets, like `to` @param share of its full strength */
  shine(from: Vector3, to: Vector3, share: number): void {
    this.lamp.position.copy(from);
    this.lamp.target.position.copy(to);
    this.lamp.intensity = INTENSITY * share;
  }

  /** Has its shadows drawn again. */
  refresh(): void {
    if (this.lamp.intensity) this.lamp.shadow.needsUpdate = true;
  }

  dispose(): void {
    this.lamp.dispose();
  }
}

export interface Hanging {
  /** 0 while no folder is open, 1 while one hangs. Eased already. */
  share: number;
  /** Middle of the open folder in world space: x to the right, y up the page, z out of it toward the reader. */
  pose: Pose;
  /** Of the open folder in that plane, cm. */
  size: { width: number; height: number };
  /** Where a lamp for it should stand and what it should be aimed at, in world space. */
  light: { from: Vector3; to: Vector3 };
}
