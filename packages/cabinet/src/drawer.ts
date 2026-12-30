import type { DrawerPlan, FolderPlan } from '@turner/library';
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
import { CUTS, FOLDER } from './layout.ts';
import {
  crowded,
  FOOT,
  headsOf,
  homeAt,
  type Leaning,
  leaningOf,
  MIDDLE,
  PLACES,
  type Stand,
  standFolders,
} from './leaning.ts';
import { Notebooks } from './notebooks.ts';
import type { Note } from './notes.ts';

/** What a folder is raised by under the pointer, cm. */
const RAISED = 1.1;
/** Time to give to lettering in a frame, ms. */
const LETTERING = 4;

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
  /** 1 while its front lies wide open. */
  mouth: Spring;
  tab: number;
  bow: number;
}

const chance = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const X = new Vector3(1, 0, 0);
const matrix = new Matrix4();
const position = new Vector3();
const quaternion = new Quaternion();
const ONE = new Vector3(1, 1, 1);
const NOWHERE = new Matrix4().makeScale(0, 0, 0);
const sticker = new Matrix4();

/** Where the paper on a tab is, in the frame of the folder's back. @param tab its place @param bow of the card */
export function stickerAt(tab: number, bow: number, out: Matrix4): Matrix4 {
  const middle = FOLDER.back + FOLDER.tab / 2 - 0.12;
  const t = Math.min(1.1, middle / FOLDER.back);
  // The card is bent there.
  const slope = (bow * 4 * (1 - 2 * t)) / FOLDER.back;
  return out.makeRotationX(Math.atan(slope)).setPosition(tab, middle, bow * 4 * t * (1 - t) + 0.07);
}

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
  /** Notebooks of each folder in the order in which they leave it. */
  private notes: Note[][] = [];
  private unpainted: number[] = [];
  /** The folder that a thumb has parted the others before. */
  gap: number | null = null;
  /** Folders whose notebooks are elsewhere. */
  private readonly emptied = new Set<number>();
  /** Folders that are somewhere else themselves. */
  private readonly lifted = new Set<number>();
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
    this.notebooks = new Notebooks(capacity * PLACES, true);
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

  /** @param notes of a folder, in the order in which they are in it */
  fill(plan: DrawerPlan, notes: (folder: FolderPlan) => Note[]): void {
    const same = this.plan?.id === plan.id;
    this.plan = plan;
    this.notes = plan.folders.map(notes);
    this.stand = standFolders(this.notes.map(({ length }) => length));
    const heads = headsOf(this.stand);
    this.folders = plan.folders.map((_, i) => ({
      head: new Spring((same && this.folders[i]?.head.value) || heads[i]!, heads[i]!),
      raise: new Spring(0),
      mouth: new Spring(0),
      tab: CUTS[i % CUTS.length]! + 0.5 * (chance(i + 3) - 0.5),
      bow: 0.25 + 0.35 * chance(i + 17),
    }));
    this.gap = null;
    this.emptied.clear();
    this.lifted.clear();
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
    this.notebooks.count = this.folders.length * PLACES;
    this.dress();
    this.block.position.set(0, FOOT, -this.stand.block);
    this.block.visible = this.folders.length > 0;
    this.stale = true;
  }

  /** Puts the notebooks of its folders in another order. */
  arrange(notes: (folder: FolderPlan) => Note[]): void {
    this.notes = this.plan?.folders.map(notes) ?? [];
    this.dress();
    this.stale = true;
  }

  private dress(): void {
    this.notes.forEach((inside, i) =>
      inside.slice(0, PLACES).forEach((note, j) => this.notebooks.dress(i * PLACES + j, note)),
    );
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
    this.gape();
  }

  raise(index: number | null): void {
    this.folders.forEach(({ raise }, i) => (raise.goal = i === index ? 1 : 0));
    this.stale = true;
  }

  /** Leaves out the notebooks of a folder, as something else draws them. */
  empty(index: number, emptied: boolean): void {
    if (emptied === this.emptied.has(index)) return;
    if (emptied) this.emptied.add(index);
    else this.emptied.delete(index);
    this.gape();
  }

  /** Leaves out a folder with all that is in it, as something else draws it. */
  lift(index: number, lifted: boolean): void {
    this.empty(index, lifted);
    if (lifted === this.lifted.has(index)) return;
    if (lifted) this.lifted.add(index);
    else this.lifted.delete(index);
    this.gape();
  }

  /** Back and front of a folder as they are now. */
  flapsOf(index: number): [Leaning, Leaning] {
    return [this.leaning(index, 0), this.leaning(index, 1)];
  }

  /** What tells a folder from others, for `TRAITS`. */
  traitsOf(index: number): [number, number, number] {
    const { tab, bow } = this.folders[index]!;
    return [tab, bow, chance(index + 0.5)];
  }

  /** What is written on the tab of a folder, on paper of its own. */
  stickerOf(index: number): InstancedMesh {
    return papers(STICKER, this.sheet, this.tabs.material as MeshStandardMaterial, 1, index);
  }

  snap(): void {
    for (const { head, raise, mouth } of this.folders) {
      head.snap();
      raise.snap();
      mouth.snap();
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
    this.folders.forEach(({ head, raise, mouth }, i) => {
      for (const [spring, rate] of [
        // They fall over one after the other.
        [head, 8.5 - 2.5 * chance(i + 40)],
        [raise, 12],
        [mouth, 12],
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

  /** Has what was put in or taken out since `step` in the next picture already. Returns true if there was any. */
  refresh(): boolean {
    if (!this.stale) return false;
    this.stale = false;
    this.pose();
    return true;
  }

  /**
   * Where a notebook is in its folder, in this frame and a standing book's axes.
   *
   * @param calm once all folders have come to rest
   */
  homeOf(index: number, out: Pose, calm = false): Pose {
    return homeAt(this.leaning(index, MIDDLE, calm), chance(index * 7), out);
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

  /** Of the back of a folder (0), its front (1), or what is between them. */
  private leaning(index: number, share: number, calm = false): Leaning {
    const head = (i: number) => this.folders[i]!.head[calm ? 'goal' : 'value'];
    const mix = 0.25 + 0.5 * chance(index + 60);
    const swung = this.swing[0]!.x * mix + this.swing[1]!.x * (1 - mix);
    const { mouth } = this.folders[index]!;
    const open = MathUtils.clamp(calm ? mouth.goal : mouth.value, 0, 1);
    const swing = calm ? 0 : MathUtils.clamp(swung, -3, 3);
    return leaningOf(this.stand, head, index, share, open, swing);
  }

  /** Opens the folder at the gap wide while its notebooks stand over it, and lets others shut. */
  private gape(): void {
    this.folders.forEach(({ mouth }, i) => {
      mouth.goal = this.gap === i && this.emptied.has(i) && !this.lifted.has(i) ? 1 : 0;
      // Nobody sees one that is somewhere else.
      if (this.lifted.has(i)) mouth.snap();
    });
    this.stale = true;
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
        matrix.compose(position, quaternion, ONE);
        mesh.setMatrixAt(i, this.lifted.has(i) ? NOWHERE : matrix);
        if (share) continue;
        const hidden = this.unpainted.includes(i) || this.lifted.has(i);
        this.tabs.setMatrixAt(i, hidden ? NOWHERE : matrix.multiply(stickerAt(tab, bow, sticker)));
      }
      const inside = this.notes[i]!;
      for (let j = 0; j < PLACES; j++) {
        const note = inside[j];
        if (note && !this.emptied.has(i)) {
          this.homeOf(i, at);
          at.position.y += lift;
          this.notebooks.place(i * PLACES + j, at, note);
        } else this.notebooks.hide(i * PLACES + j);
      }
    });
    for (const mesh of [this.backs, this.fronts, this.tabs]) mesh.instanceMatrix.needsUpdate = true;
  }
}
