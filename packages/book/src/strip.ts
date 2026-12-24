import { BufferAttribute, BufferGeometry, DynamicDrawUsage } from 'three';

/**
 * A sheet that is curved in x and y and straight along z: jacket, cloth, endpapers. Its outline is
 * rewritten in place; the texture's u follows arc length between `u0` and `u1`, and v runs from the
 * head (0) to the foot (1). Normals point to the left of the direction of travel, seen from +z.
 */
export class StripGeometry extends BufferGeometry {
  /** Outline as x, y pairs. */
  readonly outline: Float32Array;
  private readonly points: number;

  constructor(points: number, length: number, vScale = 1) {
    super();
    this.points = points;
    this.outline = new Float32Array(points * 2);
    const position = new Float32Array(points * 6);
    const uv = new Float32Array(points * 4);
    const index: number[] = [];
    for (let i = 0; i < points; i++) {
      position[i * 6 + 2] = -length / 2;
      position[i * 6 + 5] = length / 2;
      uv[i * 4 + 3] = vScale;
      const a = i * 2;
      if (i < points - 1) index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    this.setAttribute('position', new BufferAttribute(position, 3).setUsage(DynamicDrawUsage));
    this.setAttribute(
      'normal',
      new BufferAttribute(new Float32Array(points * 6), 3).setUsage(DynamicDrawUsage),
    );
    this.setAttribute('uv', new BufferAttribute(uv, 2).setUsage(DynamicDrawUsage));
    this.setIndex(index);
  }

  /** Length of the outline. */
  get arcLength(): number {
    let length = 0;
    const p = this.outline;
    for (let i = 1; i < this.points; i++) {
      length += Math.hypot(p[i * 2]! - p[i * 2 - 2]!, p[i * 2 + 1]! - p[i * 2 - 1]!);
    }
    return length;
  }

  /** Applies `outline`. */
  refresh(u0 = 0, u1 = 1): void {
    const { outline: p, points } = this;
    const position = this.attributes.position as BufferAttribute;
    const normal = this.attributes.normal as BufferAttribute;
    const uv = this.attributes.uv as BufferAttribute;
    const total = this.arcLength || 1;
    let s = 0;
    for (let i = 0; i < points; i++) {
      const x = p[i * 2]!;
      const y = p[i * 2 + 1]!;
      const before = Math.max(0, i - 1) * 2;
      const after = Math.min(points - 1, i + 1) * 2;
      const tx = p[after]! - p[before]!;
      const ty = p[after + 1]! - p[before + 1]!;
      const scale = 1 / (Math.hypot(tx, ty) || 1);
      if (i > 0) s += Math.hypot(x - p[i * 2 - 2]!, y - p[i * 2 - 1]!);
      const u = u0 + ((u1 - u0) * s) / total;
      for (let k = 0; k < 2; k++) {
        const v = i * 2 + k;
        position.setX(v, x);
        position.setY(v, y);
        normal.setXYZ(v, -ty * scale, tx * scale, 0);
        uv.setX(v, u);
      }
    }
    position.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
    this.computeBoundingSphere();
  }
}
