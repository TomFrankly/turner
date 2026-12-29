import type { DrawerPlan } from '@turner/library';
import { Spring } from '@turner/scene';
import { type Pose, Sheet } from '@turner/shelf/parts';
import {
  type BufferGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  type MeshDepthMaterial,
  type MeshStandardMaterial,
  Quaternion,
  type Ray,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { flap, TRAITS } from './card.ts';
import { paintTab, papers, STICKER } from './cards.ts';
import { CUTS, FOLDER, TRAY } from './layout.ts';
import { crowded, headsOf, type Stand, standFolders } from './leaning.ts';
import { Notebooks } from './notebooks.ts';
import type { Note } from './notes.ts';

/** Notebooks of a closed folder that show. */
const SHOWN = 4;
/** What a folder is raised by under the pointer, cm. */
const RAISED = 1.1;
/** How far the front of a closed folder leans before its back, as a share of the room that the folder has. */
const MOUTH = 0.7;
/** Time to give to lettering in a frame, ms. */
const LETTERING = 4;
const FOOT = TRAY.floor + 0.05;

export interface DrawerParts {
  tray: BufferGeometry;
  runners: BufferGeometry;
  follower: BufferGeometry;
  oak: MeshStandardMaterial;
  wood: MeshStandardMaterial;
  steel: MeshStandardMaterial;
  card: MeshStandardMaterial;
  cardShadow: MeshDepthMaterial;
  paper: MeshStandardMaterial;
}

interface Folder {
  /** Where its head is, from the inside of the face, cm. */
  head: Spring;
  raise: Spring;
  tab: number;
  bow: number;
}

const chance = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const X = new Vector3(1, 0, 0);
const TO_READER = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2);
const matrix = new Matrix4();
const position = new Vector3();
const quaternion = new Quaternion();
const bent = new Quaternion();
const ONE = new Vector3(1, 1, 1);
const NONE = new Vector3();

/**
 * What is behind the face of a drawer: the tray, folders and the notebooks in them. Its frame has the middle of
 * the foot of the face at the origin, on the inside, and the tray toward -z.
 */
export class DrawerContents extends Group {
  readonly notebooks: Notebooks;
  private readonly sheet: Sheet;
  private readonly backs: InstancedMesh;
  private readonly fronts: InstancedMesh;
  private readonly tabs: InstancedMesh;
  private readonly traits: InstancedBufferAttribute;
  private readonly block: Mesh;
  private plan: DrawerPlan | null = null;
  private stand: Stand = standFolders([]);
  private folders: Folder[] = [];
  private notes: Note[][] = [];
  private unpainted: number[] = [];
  private gap: number | null = null;
  /** The folder whose notebooks are elsewhere. */
  private emptied: number | null = null;
  /** Folders swing when the drawer is moved: two pendulums, of which each folder is a mixture. */
  private readonly swing = [
    { x: 0, v: 0, rate: 9, damping: 0.3 },
    { x: 0, v: 0, rate: 12.5, damping: 0.24 },
  ];
  private stale = true;

  constructor(
    parts: DrawerParts,
    readonly capacity: number,
    tab: { width: number; height: number },
  ) {
    super();
    this.sheet = new Sheet(tab.width, tab.height, capacity);
    this.traits = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    const card = (height: number, tabbed: boolean) => {
      const geometry = flap(height, tabbed);
      geometry.setAttribute(TRAITS, this.traits);
      const mesh = new InstancedMesh(geometry, parts.card, capacity);
      mesh.customDepthMaterial = parts.cardShadow;
      return mesh;
    };
    this.backs = card(FOLDER.back, true);
    this.fronts = card(FOLDER.front, false);
    const paper = parts.paper.clone();
    paper.onBeforeCompile = parts.paper.onBeforeCompile;
    paper.customProgramCacheKey = parts.paper.customProgramCacheKey;
    paper.map = this.sheet.texture;
    this.tabs = papers(STICKER, this.sheet, paper, capacity);
    this.notebooks = new Notebooks(capacity * SHOWN, true);
    this.block = new Mesh(parts.follower, parts.wood);
    for (const mesh of [
      new Mesh(parts.tray, parts.oak),
      new Mesh(parts.runners, parts.steel),
      this.block,
      this.backs,
      this.fronts,
    ]) {
      mesh.castShadow = mesh.receiveShadow = true;
      this.add(mesh);
    }
    for (const mesh of [this.backs, this.fronts, this.tabs]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
    }
    this.add(this.tabs, this.notebooks);
  }

  get materials(): MeshStandardMaterial[] {
    return [this.tabs.material as MeshStandardMaterial, ...this.notebooks.materials];
  }

  get bytes(): number {
    return this.sheet.bytes;
  }

  get drawerId(): string | null {
    return this.plan?.id ?? null;
  }

  fill(plan: DrawerPlan, notes: (bookId: string) => Note | undefined): void {
    const same = this.plan?.id === plan.id;
    this.plan = plan;
    this.notes = plan.folders.map(({ bookIds }) => bookIds.flatMap((id) => notes(id) ?? []));
    this.stand = standFolders(this.notes.map(({ length }) => length));
    const heads = headsOf(this.stand);
    this.folders = plan.folders.map((_, i) => ({
      head: new Spring((same && this.folders[i]?.head.value) || heads[i]!, heads[i]!),
      raise: new Spring(0),
      tab: CUTS[i % CUTS.length]! + 0.5 * (chance(i + 3) - 0.5),
      bow: 0.25 + 0.35 * chance(i + 17),
    }));
    this.gap = this.emptied = null;
    const color = new Color();
    this.folders.forEach(({ tab, bow }, i) => {
      this.traits.setXYZ(i, tab, bow, chance(i + 0.5));
      this.backs.setColorAt(i, color.set(plan.folders[i]!.color));
      this.fronts.setColorAt(i, color);
    });
    this.traits.needsUpdate = true;
    for (const mesh of [this.backs, this.fronts])
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const mesh of [this.backs, this.fronts, this.tabs]) mesh.count = this.folders.length;
    this.unpainted = plan.folders.map((_, i) => i);
    this.notebooks.count = this.folders.length * SHOWN;
    this.notes.forEach((inside, i) =>
      inside.slice(0, SHOWN).forEach((note, k) => this.notebooks.dress(i * SHOWN + k, note)),
    );
    this.block.position.set(0, FOOT, -this.stand.block);
    this.block.visible = this.folders.length > 0;
    this.stale = true;
  }

  indexOf(folderId: string | null): number | null {
    const index = this.plan?.folders.findIndex(({ id }) => id === folderId) ?? -1;
    return index < 0 ? null : index;
  }

  /** Distance of a folder's foot from the inside of the face, cm. */
  footOf(index: number): number {
    return this.stand.feet[index] ?? 0;
  }

  /** So full that tabs can be read only where folders are parted. */
  get crowded(): boolean {
    return this.folders.length > 0 && crowded(this.stand.pitches);
  }

  /** The folder that is nearest to a distance from the face. */
  nearest(along: number): number {
    let best = 0;
    this.stand.feet.forEach((foot, i) => {
      if (Math.abs(foot - along) < Math.abs(this.stand.feet[best]! - along)) best = i;
    });
    return best;
  }

  /** Parts the folders in front of one of them. */
  part(index: number | null): void {
    if (index === this.gap) return;
    this.gap = index;
    headsOf(this.stand, index).forEach((head, i) => (this.folders[i]!.head.goal = head));
    this.stale = true;
  }

  raise(index: number | null): void {
    this.folders.forEach(({ raise }, i) => (raise.goal = i === index ? 1 : 0));
    this.stale = true;
  }

  /** Leaves out the notebooks of a folder, as something else draws them. */
  empty(index: number | null): void {
    if (index === this.emptied) return;
    this.emptied = index;
    this.stale = true;
  }

  snap(): void {
    for (const { head, raise } of this.folders) {
      head.snap();
      raise.snap();
    }
    for (const swing of this.swing) swing.x = swing.v = 0;
    this.stale = true;
  }

  /** @param acceleration of the drawer, cm/s² @returns whether anything has moved */
  step(dt: number, acceleration: number): boolean {
    let moving = this.stale;
    for (const swing of this.swing) {
      if (!acceleration && !swing.x && !swing.v) continue;
      moving = true;
      const steps = Math.max(1, Math.ceil(dt * 120));
      for (let i = 0; i < steps; i++) {
        const { rate, damping } = swing;
        // What the drawer does they are slow to follow. The number is found by eye.
        const pull = acceleration * 0.24 - rate * rate * swing.x - 2 * damping * rate * swing.v;
        swing.v += (pull * dt) / steps;
        swing.x += (swing.v * dt) / steps;
      }
      if (!acceleration && Math.abs(swing.x) < 0.005 && Math.abs(swing.v) < 0.05)
        swing.x = swing.v = 0;
    }
    this.folders.forEach(({ head, raise }, i) => {
      for (const [spring, rate] of [
        // They fall over one after the other.
        [head, 8.5 - 2.5 * chance(i + 40)],
        [raise, 12],
      ] as const) {
        if (spring.value === spring.goal && !spring.velocity) continue;
        spring.step(dt, rate);
        if (Math.abs(spring.value - spring.goal) < 0.004 && Math.abs(spring.velocity) < 0.02)
          spring.snap();
        moving = true;
      }
    });
    if (moving) this.pose();
    this.stale = false;
    return moving;
  }

  /** Where a notebook is in its folder, in this frame and a standing book's axes. */
  homeOf(index: number, k: number, out: Pose): Pose {
    const inside = this.notes[index] ?? [];
    // Two piles side by side.
    const pile = k % 2;
    const depth = Math.floor(k / 2);
    const deep = Math.max(1, Math.ceil(inside.length / 2));
    const room = this.stand.pitches[index]! - 0.5;
    const forward = 0.45 + (room * (depth + 0.5)) / deep;
    const { foot, lean } = this.leaning(index, forward / this.stand.pitches[index]!);
    const own = chance(index * 31 + k);
    quaternion.setFromAxisAngle(X, -lean);
    out.position
      .set((pile - 0.5) * 16.4 + (own - 0.5) * 0.4, 0.1 + 0.9 * chance(index * 7 + k + 0.3), 0)
      .applyQuaternion(quaternion);
    out.position.y += FOOT;
    out.position.z += -foot;
    out.quaternion.copy(quaternion).multiply(TO_READER);
    return out;
  }

  /** Just above the tab of a folder, in this frame. */
  tabOf(index: number, out: Vector3): Vector3 {
    const { foot, lean } = this.leaning(index, 0);
    const length = FOLDER.back + FOLDER.tab + 0.5;
    return out.set(
      this.folders[index]!.tab,
      FOOT + length * Math.cos(lean),
      -foot - length * Math.sin(lean),
    );
  }

  /** The folder that a ray in this frame meets, and how far off. */
  pick(ray: Ray): { index: number; distance: number } | null {
    let best: { index: number; distance: number } | null = null;
    this.folders.forEach(({ tab }, i) => {
      // Neither the raising under the pointer nor the swinging counts, so as not to slip from under it.
      for (const share of [0, 1]) {
        const { foot, lean } = this.leaning(i, share, true);
        const normal = position.set(0, Math.sin(lean), Math.cos(lean));
        const toward = normal.dot(ray.direction);
        if (Math.abs(toward) < 1e-4) continue;
        const [ox, oy, oz] = [ray.origin.x, ray.origin.y - FOOT, ray.origin.z + foot];
        const distance = -(oy * normal.y + oz * normal.z) / toward;
        if (distance <= 0 || distance >= (best?.distance ?? Infinity)) continue;
        const x = ox + ray.direction.x * distance;
        const y = oy + ray.direction.y * distance;
        const z = oz + ray.direction.z * distance;
        const up = y * Math.cos(lean) - z * Math.sin(lean);
        const onTab = share === 0 && Math.abs(x - tab) < FOLDER.tabWidth / 2 + 0.8;
        const top = share ? FOLDER.front : FOLDER.back + (onTab ? FOLDER.tab : 0);
        if (Math.abs(x) < FOLDER.width / 2 && up > 0 && up < top) best = { index: i, distance };
      }
    });
    return best;
  }

  /** Letters tabs for a few milliseconds, those at the gap first. Until then a tab is bare. */
  letter(renderer: WebGLRenderer): boolean {
    if (!this.unpainted.length) return false;
    const start = performance.now();
    const middle = this.gap ?? 0;
    this.unpainted.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    do {
      const index = this.unpainted.shift()!;
      const { label, color } = this.plan!.folders[index]!;
      this.sheet.paint(renderer, index, (ctx, area) => paintTab(ctx, area, label, color));
    } while (this.unpainted.length && performance.now() - start < LETTERING);
    this.sheet.flush(renderer);
    this.stale = true;
    return true;
  }

  dispose(): void {
    this.sheet.dispose();
    this.notebooks.dispose();
    for (const mesh of [this.backs, this.fronts, this.tabs]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    (this.tabs.material as MeshStandardMaterial).dispose();
    this.removeFromParent();
  }

  /** Foot and lean of the back of a folder (0), its front (1), or what is between them. */
  private leaning(index: number, share: number, calm = false): { foot: number; lean: number } {
    const { head } = this.folders[index]!;
    const pitch = this.stand.pitches[index]!;
    const foot = this.stand.feet[index]!;
    let at = calm ? head.goal : head.value;
    if (share > 0) {
      const before = index ? this.folders[index - 1]!.head : null;
      const beforeAt = before ? (calm ? before.goal : before.value) : 0;
      // The front lies against the folder before it if that has been pushed away.
      const closed = at - pitch * MOUTH;
      const front =
        this.gap === index && this.emptied === index ? Math.min(closed, beforeAt + 1.2) : closed;
      at += (front - at) * share;
    }
    if (!calm) {
      const mix = 0.25 + 0.5 * chance(index + 60);
      const swung = this.swing[0]!.x * mix + this.swing[1]!.x * (1 - mix);
      at += MathUtils.clamp(swung, -3, 3);
    }
    const foremost = foot - share * Math.min(0.5, pitch * 0.4);
    const across = MathUtils.clamp((at - foremost) / FOLDER.back, -0.7, 0.7);
    return { foot: foremost, lean: Math.asin(across) };
  }

  private pose(): void {
    const at: Pose = { position: new Vector3(), quaternion: new Quaternion() };
    this.folders.forEach(({ raise, tab, bow }, i) => {
      const lift = raise.value * RAISED;
      for (const [mesh, share] of [
        [this.backs, 0],
        [this.fronts, 1],
      ] as const) {
        const { foot, lean } = this.leaning(i, share);
        quaternion.setFromAxisAngle(X, -lean);
        position.set(0, lift, 0).applyQuaternion(quaternion);
        position.y += FOOT;
        position.z -= foot;
        mesh.setMatrixAt(i, matrix.compose(position, quaternion, ONE));
        if (share) continue;
        const middle = FOLDER.back + FOLDER.tab / 2 - 0.12;
        const t = Math.min(1.1, middle / FOLDER.back);
        position.set(tab, middle, bow * 4 * t * (1 - t) + 0.07).applyMatrix4(matrix);
        // The card is bent there.
        const slope = (bow * 4 * (1 - 2 * t)) / FOLDER.back;
        quaternion.multiply(bent.setFromAxisAngle(X, Math.atan(slope)));
        this.tabs.setMatrixAt(
          i,
          matrix.compose(position, quaternion, this.unpainted.includes(i) ? NONE : ONE),
        );
      }
      const inside = this.notes[i]!;
      for (let k = 0; k < SHOWN; k++) {
        const note = inside[k];
        if (note && i !== this.emptied) {
          this.homeOf(i, k, at);
          at.position.y += lift;
          this.notebooks.place(i * SHOWN + k, at, note);
        } else this.notebooks.hide(i * SHOWN + k);
      }
    });
    for (const mesh of [this.backs, this.fronts, this.tabs]) mesh.instanceMatrix.needsUpdate = true;
  }
}
