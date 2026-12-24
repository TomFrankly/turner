import type { LibraryArrangement } from '@turner/core';
import { Color, Group, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { CORNICE_REACH, Joiner, measure, PANEL_PROFILE, type Run } from './joinery.ts';
import { Floorboards, FLOOR_SIZE, paintedWood, plaster } from './surfaces.ts';

/** Extent of the bookcases on the floor. */
export interface Plan {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Top of the bookcases. */
  height: number;
}

/** Bookcases that stand side by side, facing the same way, form a run. */
export function findRuns(arrangement: LibraryArrangement): Run[] {
  const { width } = measure(arrangement.spec);
  const runs: (Run & { from: number; to: number; across: number })[] = [];
  for (const place of arrangement.bookcases) {
    const [cos, sin] = [Math.cos(place.rotation), Math.sin(place.rotation)];
    const along = place.x * cos - place.z * sin;
    const across = place.x * sin + place.z * cos;
    const near = runs.find(
      (run) =>
        Math.abs(Math.sin((run.rotation - place.rotation) / 2)) < 1e-3 &&
        Math.abs(run.across - across) < 1 &&
        along - run.to < width * 1.1 &&
        run.from - along < width * 1.1,
    );
    if (near) {
      near.cases.push(place.index);
      near.from = Math.min(near.from, along);
      near.to = Math.max(near.to, along);
    } else {
      const { x, z, rotation } = place;
      runs.push({ cases: [place.index], x, z, rotation, width, from: along, to: along, across });
    }
  }
  return runs.map(({ from, to, across, rotation, cases }) => {
    const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
    const middle = (from + to) / 2;
    const alongOf = (index: number) => {
      const place = arrangement.bookcases.find((b) => b.index === index)!;
      return place.x * cos - place.z * sin;
    };
    return {
      cases: cases.sort((a, b) => alongOf(a) - alongOf(b)),
      x: middle * cos + across * sin,
      z: -middle * sin + across * cos,
      rotation,
      width: to - from + width,
    };
  });
}

export function planOf(arrangement: LibraryArrangement, runs: Run[]): Plan {
  const { depth, height } = measure(arrangement.spec);
  const plan: Plan = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, height };
  for (const run of runs) {
    const [cos, sin] = [Math.cos(run.rotation), Math.sin(run.rotation)];
    for (const along of [-run.width / 2, run.width / 2]) {
      for (const out of [0, depth + CORNICE_REACH]) {
        const x = run.x + along * cos + out * sin;
        const z = run.z - along * sin + out * cos;
        plan.minX = Math.min(plan.minX, x);
        plan.maxX = Math.max(plan.maxX, x);
        plan.minZ = Math.min(plan.minZ, z);
        plan.maxZ = Math.max(plan.maxZ, z);
      }
    }
  }
  return plan;
}

/** Floor in front of the bookcases for the reader and the camera. */
const SIDE = 230;
const FRONT = 420;
const DADO = 92;

/** What the bookcases stand in: a panelled room with a wooden floor, or a bare wall. */
export class Setting extends Group {
  private readonly wall = plaster();
  private readonly wood = paintedWood();
  private readonly floor: MeshStandardMaterial;

  get materials(): MeshStandardMaterial[] {
    return [this.wall, this.wood, this.floor];
  }

  constructor(private readonly kind: 'room' | 'plain') {
    super();
    this.floor =
      kind === 'room'
        ? new Floorboards()
        : new MeshStandardMaterial({ color: new Color(0.13, 0.115, 0.095), roughness: 0.9 });
  }

  async load(): Promise<void> {
    if (this.floor instanceof Floorboards) await this.floor.load();
  }

  build(plan: Plan, runs: Run[]): void {
    this.clear();
    const x0 = plan.minX - SIDE;
    const x1 = plan.maxX + SIDE;
    const z0 = Math.min(0, plan.minZ) - 0.6;
    const z1 = plan.maxZ + FRONT;
    // A hall of bookcases is taller than a study.
    const ceiling = Math.max(plan.height + (runs.length > 1 ? 210 : 75), 300);
    const add = (mesh: Mesh) => {
      mesh.receiveShadow = true;
      this.add(mesh);
      return mesh;
    };

    const floor = add(new Mesh(new PlaneGeometry(x1 - x0, z1 - z0), this.floor));
    const uv = floor.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      // Boards run along the wall.
      uv.setXY(i, (uv.getY(i) * (z1 - z0)) / FLOOR_SIZE, (uv.getX(i) * (x1 - x0)) / FLOOR_SIZE);
    }
    floor.rotation.x = -Math.PI / 2;
    floor.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);

    // Each wall is seen only from inside, so a camera may stand back beyond it.
    const wall = (width: number, x: number, z: number, rotation: number) => {
      const mesh = add(new Mesh(new PlaneGeometry(width, ceiling), this.wall));
      mesh.position.set(x, ceiling / 2, z);
      mesh.rotation.y = rotation;
    };
    wall(x1 - x0, (x0 + x1) / 2, z0, 0);
    if (this.kind === 'plain') return;
    wall(z1 - z0, x0, (z0 + z1) / 2, Math.PI / 2);
    wall(z1 - z0, x1, (z0 + z1) / 2, -Math.PI / 2);

    const j = new Joiner();
    const skirting: Parameters<Joiner['moulding']>[0] = [
      [0, 0, true],
      [1.6, 0, true],
      [1.6, 13, true],
      [1.1, 14.5],
      [0.5, 15.2],
      [0.4, 16.4, true],
      [0, 16.4, true],
    ];
    const rail: Parameters<Joiner['moulding']>[0] = [
      [0, 0, true],
      [0.7, 0.4, true],
      [0.9, 2],
      [1.8, 3.2],
      [2.6, 4, true],
      [2.6, 5, true],
      [0, 5.4, true],
    ];
    const cornice: Parameters<Joiner['moulding']>[0] = [
      [0, -22, true],
      [1.5, -21.5, true],
      [1.5, -19, true],
      [2.5, -13],
      [5, -8],
      [9, -4.5],
      [14, -3, true],
      [15, -3, true],
      [15, 0, true],
    ];
    j.moulding(
      cornice,
      [
        [x0, z1],
        [x0, z0],
        [x1, z0],
        [x1, z1],
      ],
      ceiling,
    );

    // Skirting, rail and panels fill what the bookcases leave clear of the back wall.
    const taken = runs
      .filter((run) => Math.abs(run.z) < 5 && Math.abs(Math.sin(run.rotation / 2)) < 0.1)
      .map((run) => [run.x - run.width / 2, run.x + run.width / 2] as const)
      .sort((a, b) => a[0] - b[0]);
    let from = x0;
    for (const [left, right] of [...taken, [x1, x1] as const]) {
      const path: [number, number][] = [
        [from, z0],
        [left, z0],
      ];
      if (from === x0) path.unshift([x0, z1]);
      if (left === x1) path.push([x1, z1]);
      j.moulding(skirting, path, 0);
      j.moulding(rail, path, DADO);
      this.panels(j, from, left, z0, ceiling);
      from = right;
    }
    // Casts no shadow: sunlight comes in through the left-hand wall, which is not cut out for windows.
    add(new Mesh(j.build(), this.wood));

    const top = new Mesh(new PlaneGeometry(x1 - x0, z1 - z0), this.wall);
    top.rotation.x = Math.PI / 2;
    top.position.set((x0 + x1) / 2, ceiling, (z0 + z1) / 2);
    this.add(top);
  }

  private panels(j: Joiner, from: number, to: number, z: number, ceiling: number): void {
    const gap = 15;
    const count = Math.floor((to - from - gap) / 88);
    if (count < 1) return;
    const width = (to - from - gap) / count - gap;
    for (let i = 0; i < count; i++) {
      const x = from + gap + i * (width + gap);
      j.panel(PANEL_PROFILE, x, 16.4 + gap - 4, width, DADO - 16.4 - 2 * gap + 8, z);
      j.panel(PANEL_PROFILE, x, DADO + 5 + gap, width, ceiling - 22 - DADO - 5 - 2 * gap, z);
    }
  }

  override clear(): this {
    for (const child of this.children) if (child instanceof Mesh) child.geometry.dispose();
    return super.clear();
  }

  dispose(): void {
    this.clear();
    for (const material of [this.wall, this.wood, this.floor]) {
      material.map?.dispose();
      material.normalMap?.dispose();
      material.dispose();
    }
  }
}
