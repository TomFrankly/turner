import type { BookSize, ShelfBook } from '@turner/core';
import type { Binding, Steps } from '@turner/cover';
import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  Color,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  NearestFilter,
  type PerspectiveCamera,
  Quaternion,
  RGBAFormat,
  Sphere,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { bookGeometry } from './book-geometry.ts';
import {
  bookMaterial,
  bookShadowMaterial,
  type BookUniforms,
  BOOKS_PER_ROW,
  TEXELS,
} from './book-material.ts';
import { detailTexture } from './detail.ts';
import type { Pose } from './pose.ts';
import { type Context2D, type Rect, Sheet } from './sheet.ts';
import type { Wardrobe } from './wardrobe.ts';

/** How much video memory to spend on lettering and artwork for books close by. */
export interface Budget {
  /** Spines at 128 × 1024 pixels. */
  spines: number;
  /** Covers at 512 × 768 pixels. */
  covers: number;
}

export interface Volume {
  readonly slot: number;
  book: ShelfBook;
  size: BookSize;
  /** Shows its cover, and so needs one even from afar. */
  facing: boolean;
  /** Where it is now. */
  pose: Pose;
  /** 1 on the shelf, 0 out in the light. */
  shelter: number;
  /** Clearance under the shelf above, cm. */
  clearance: number;
  visible: boolean;
  /** How far its cover has faded in over the bare cloth, 0 to 1. */
  covered: number;
}

/** A book whose design changes, because pictures of it have arrived: lettering fades out, and the new in. */
interface Change {
  time: number;
  painted: boolean;
  from: Color;
  to: Color;
}

const BINDINGS: Record<Binding, number> = {
  cloth: 0,
  jacket: 1,
  leather: 2,
  booklet: 3,
  quarter: 4,
};

const STRIDE = TEXELS * 4;
/** Fade between resolutions, per second. */
const FADE = 5;
/** Half the time that a change of design takes, seconds. */
const CHANGE = 0.35;
/** Time per frame for painting, ms; more while a library first appears. */
const PAINT_MS = 4;
const FIRST_PAINT_MS = 14;
/** On-screen height in device pixels from which bevels and headbands are worth drawing. */
const NEAR_PIXELS = 150;
/** On-screen height from which it matters what is printed on a book. */
const LEGIBLE_PIXELS = 50;

/** A panel being painted, a few steps in each frame. */
interface Job {
  steps: Steps;
  isWanted(): boolean;
  finish(): void;
}

interface Tier {
  sheet: Sheet;
  /** Cell of each book that has one. */
  cells: Map<Volume, { cell: number; ready: boolean; fade: number; used: number }>;
  free: number[];
}

/**
 * Draws every book in the library with three draw calls: books near the eye, books further off, and plain
 * boxes for the shadow pass. What differs between books is read from a data texture in the shader; the
 * vertex buffers hold no more than the numbers of the books in view.
 *
 * Lettering comes from two sheets. A small one holds the spine of every book; a large one is shared out
 * among the books nearest the eye, repainted as the reader moves. Covers have a pair of their own.
 */
export class Volumes extends Group {
  readonly material: MeshStandardMaterial;
  /** Something else needs the time: paint no more than one step in a frame. */
  hurried = false;
  /** Set when shadows anywhere may have changed. */
  shadowsChanged = true;
  /** Where books have moved, so that shadows have changed there alone. Whoever draws them empties it. */
  readonly disturbed = new Box3();

  private readonly data: Float32Array;
  private readonly texture: DataTexture;
  private readonly near: Mesh<InstancedBufferGeometry>;
  private readonly far: Mesh<InstancedBufferGeometry>;
  private readonly casters: Mesh<InstancedBufferGeometry>;
  private readonly uniforms: BookUniforms;
  private readonly detail = detailTexture();
  private readonly spines: Sheet;
  private covers: Tier;
  private readonly nearSpines: Tier;
  private readonly nearCovers: Tier;

  private readonly volumes: (Volume | undefined)[];
  private readonly free: number[] = [];
  private stocked = 0;
  /** Spines waiting to be painted for the first time, or again. */
  private readonly unpainted = new Set<Volume>();
  private readonly uncovered = new Set<Volume>();
  private readonly queue: { tier: Tier; volume: Volume }[] = [];
  private job: Job | null = null;
  private readonly loading = new Set<Volume>();
  private readonly changes = new Map<Volume, Change>();
  /** Books whose covers have been painted and are fading in. */
  private readonly appearing = new Set<Volume>();
  private touched = true;
  private listed = false;
  private settled = 0;
  /** Counts frames, to find the cells unused for longest. */
  private tick = 0;
  /** A book whose cover is wanted whatever its size on screen. */
  private wanted: Volume | null = null;

  private readonly frustum = new Frustum();
  private readonly viewProjection = new Matrix4();
  private readonly lastView = new Matrix4();
  private readonly sphere = new Sphere();
  private readonly eye = new Vector3();
  private readonly corner = new Vector3();
  private readonly turn = new Quaternion();
  private readonly color = new Color();

  constructor(
    private readonly wardrobe: Wardrobe,
    readonly capacity: number,
    covers: number,
    budget: Budget,
  ) {
    super();
    this.volumes = new Array(capacity);
    for (let i = capacity - 1; i >= 0; i--) this.free.push(i);

    const rows = Math.ceil(capacity / BOOKS_PER_ROW);
    this.data = new Float32Array(BOOKS_PER_ROW * rows * STRIDE);
    this.texture = new DataTexture(this.data, BOOKS_PER_ROW * TEXELS, rows, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.needsUpdate = true;

    this.spines =
      capacity <= 2048
        ? new Sheet(32, 256, capacity)
        : new Sheet(20, 160, Math.min(capacity, 5100));
    this.covers = tier(coverSheet(covers));
    this.nearSpines = tier(new Sheet(128, 1024, budget.spines));
    this.nearCovers = tier(new Sheet(512, 768, budget.covers));

    this.uniforms = {
      books: { value: this.texture },
      spines: { value: this.spines.texture },
      nearSpines: { value: this.nearSpines.sheet.texture },
      covers: { value: this.covers.sheet.texture },
      nearCovers: { value: this.nearCovers.sheet.texture },
      detail: { value: this.detail },
    };
    this.material = bookMaterial(this.uniforms);
    const mesh = (detail: 'near' | 'far') => {
      const result = new Mesh(instanced(bookGeometry(detail), capacity), this.material);
      result.receiveShadow = true;
      result.frustumCulled = false;
      return result;
    };
    this.near = mesh('near');
    this.far = mesh('far');

    const boxes = instanced(new BoxGeometry(1, 1, 1), capacity);
    const all = boxes.getAttribute('book') as InstancedBufferAttribute;
    for (let i = 0; i < capacity; i++) all.setX(i, i);
    // Two materials, because the shadow pass sets the side of the one according to that of the other: were
    // they the same, it would draw the fronts of the boxes one time and their backs the next.
    this.casters = new Mesh(boxes, bookShadowMaterial(this.uniforms.books));
    this.casters.customDepthMaterial = bookShadowMaterial(this.uniforms.books);
    this.casters.castShadow = true;
    this.casters.frustumCulled = false;
    // Present for the shadow pass, absent from the picture.
    this.casters.onBeforeShadow = () => void (boxes.instanceCount = this.highest());
    this.casters.onBeforeRender = () => void (boxes.instanceCount = 0);
    this.add(this.near, this.far, this.casters);
  }

  /** Video memory in bytes, mipmaps included. */
  get textureBytes(): number {
    const sheets = [this.spines, this.nearSpines.sheet, this.covers.sheet, this.nearCovers.sheet];
    return sheets.reduce((sum, sheet) => sum + sheet.bytes, this.data.byteLength);
  }

  get inView(): { near: number; far: number } {
    return { near: this.near.geometry.instanceCount, far: this.far.geometry.instanceCount };
  }

  /** Spines not painted yet. */
  get unlettered(): number {
    return this.unpainted.size;
  }

  /** True while spines are still to be lettered or resolutions are fading. */
  get busy(): boolean {
    return this.unpainted.size > 0 || this.queue.length > 0 || this.uncovered.size > 0;
  }

  get size(): number {
    return this.stocked;
  }

  insert(book: ShelfBook, size: BookSize, pose: Pose): Volume {
    const slot = this.free.pop();
    if (slot === undefined) throw new RangeError('The shelf is full');
    const volume: Volume = {
      slot,
      book,
      size,
      pose,
      facing: false,
      shelter: 1,
      clearance: 3,
      visible: true,
      covered: 0,
    };
    this.volumes[slot] = volume;
    this.stocked++;
    this.redress(volume);
    return volume;
  }

  withdraw(volume: Volume): void {
    this.volumes[volume.slot] = undefined;
    this.data.fill(0, volume.slot * STRIDE, (volume.slot + 1) * STRIDE);
    this.free.push(volume.slot);
    this.stocked--;
    this.unpainted.delete(volume);
    this.uncovered.delete(volume);
    this.changes.delete(volume);
    this.appearing.delete(volume);
    for (const t of [this.covers, this.nearSpines, this.nearCovers]) release(t, volume);
    this.touched = this.shadowsChanged = true;
  }

  /** Applies a change of book, size or colours. */
  redress(volume: Volume): void {
    this.dye(volume);
    this.changes.delete(volume);
    this.unpainted.add(volume);
    for (const t of [this.covers, this.nearSpines, this.nearCovers]) release(t, volume);
    const at = volume.slot * STRIDE;
    volume.covered = 0;
    this.data[at + 29] = this.data[at + 30] = 0;
    if (volume.facing) this.uncovered.add(volume);
    this.place(volume);
  }

  private dye({ book, size, slot }: Volume): void {
    const { palette, binding, whim } = this.wardrobe.look(book, size);
    const at = slot * STRIDE;
    this.data[at + 3] = BINDINGS[binding];
    this.color.set(palette.accent);
    this.data.set([this.color.r, this.color.g, this.color.b, whim], at + 12);
  }

  /** Copies a book's pose and state to the shader. */
  place(volume: Volume): void {
    const { pose, size, slot } = volume;
    const { data } = this;
    const at = slot * STRIDE;
    const scale = volume.visible ? 1 : 0;
    this.disturb(at);
    pose.position.toArray(data, at);
    pose.quaternion.toArray(data, at + 4);
    data[at + 8] = size.thickness * scale;
    data[at + 9] = size.height * scale;
    data[at + 10] = size.width * scale;
    data[at + 11] = volume.shelter;
    data[at + 31] = volume.clearance;
    this.disturb(at);
    this.touched = true;
  }

  /** Counts the place of a book, as the shader knows it, among those where shadows have changed. */
  private disturb(at: number): void {
    const { data, corner, turn } = this;
    const [thickness, height, width] = [data[at + 8]!, data[at + 9]!, data[at + 10]!];
    if (!height) return;
    turn.fromArray(data, at + 4);
    for (let i = 0; i < 8; i++) {
      corner.set(
        thickness * (i & 1 ? 0.5 : -0.5),
        i & 2 ? height : 0,
        width * (i & 4 ? 0.5 : -0.5),
      );
      corner.applyQuaternion(turn);
      corner.x += data[at]!;
      corner.y += data[at + 1]!;
      corner.z += data[at + 2]!;
      this.disturbed.expandByPoint(corner);
    }
  }

  /** Unlike other changes this one shows in the very next picture, even without a `prepare` before it. */
  setVisible(volume: Volume, visible: boolean): void {
    if (volume.visible === visible) return;
    volume.visible = visible;
    this.place(volume);
    this.texture.needsUpdate = true;
  }

  setFacing(volume: Volume, facing: boolean): void {
    if (volume.facing === facing) return;
    volume.facing = facing;
    if (facing && !this.covers.cells.has(volume)) this.uncovered.add(volume);
  }

  /** Makes room for the covers of a library in which `count` books face the room. */
  reserveCovers(count: number): void {
    if (count <= this.covers.sheet.capacity) return;
    this.covers.sheet.dispose();
    this.covers = tier(coverSheet(count));
    this.uniforms.covers.value = this.covers.sheet.texture;
    for (const volume of this.volumes) {
      if (!volume) continue;
      if (!this.nearCovers.cells.get(volume)?.ready) this.uncover(volume);
      if (volume.facing) this.uncovered.add(volume);
    }
  }

  /** Shows bare cloth until a cover is painted. */
  private uncover(volume: Volume): void {
    volume.covered = 0;
    this.appearing.delete(volume);
    this.data[volume.slot * STRIDE + 30] = 0;
  }

  /** Has a book's cover painted in full, before it is turned toward the reader. */
  want(volume: Volume | null): void {
    if (this.wanted === volume) return;
    this.wanted = volume;
    this.listed = false;
  }

  /**
   * Chooses what to draw for a view and paints what it calls for. `height` is that of the drawing buffer.
   * Returns true if the picture has changed.
   */
  prepare(renderer: WebGLRenderer, camera: PerspectiveCamera, height: number, dt: number): boolean {
    this.tick++;
    camera.updateMatrixWorld();
    const moved = !this.lastView.equals(camera.matrixWorld);
    this.lastView.copy(camera.matrixWorld);
    this.settled = moved || this.touched ? 0 : this.settled + dt;
    let changed = this.touched;
    if (moved || this.touched || !this.listed) {
      this.list(camera, height);
      this.listed = true;
      changed = true;
    }
    changed = this.paint(renderer) || changed;
    changed = this.fade(dt) || changed;
    if (this.touched) {
      this.touched = false;
      this.texture.needsUpdate = true;
    }
    return changed;
  }

  dispose(): void {
    for (const sheet of [
      this.spines,
      this.nearSpines.sheet,
      this.covers.sheet,
      this.nearCovers.sheet,
    ]) {
      sheet.dispose();
    }
    this.texture.dispose();
    this.detail.dispose();
    this.material.dispose();
    for (const mesh of [this.near, this.far, this.casters]) {
      mesh.geometry.dispose();
      (mesh.material as MeshStandardMaterial).dispose();
      mesh.customDepthMaterial?.dispose();
    }
  }

  private highest(): number {
    let last = this.capacity;
    while (last > 0 && !this.volumes[last - 1]) last--;
    return last;
  }

  /** Sorts the books in view into near and far, and shares out the large sheets. */
  private list(camera: PerspectiveCamera, height: number): void {
    const { near, far, eye, sphere } = this;
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.viewProjection.multiply(this.matrixWorld);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    eye.setFromMatrixPosition(camera.matrixWorld);
    this.worldToLocal(eye);
    // Device pixels per cm at a distance of 1 cm.
    const focal = (height / 2) * camera.projectionMatrix.elements[5]!;
    const nearList = near.geometry.getAttribute('book') as InstancedBufferAttribute;
    const farList = far.geometry.getAttribute('book') as InstancedBufferAttribute;
    let nears = 0;
    let fars = 0;
    const spines: { volume: Volume; pixels: number }[] = [];
    const covers: { volume: Volume; pixels: number }[] = [];
    const awaiting: { volume: Volume; pixels: number }[] = [];
    const small = this.spines.cellHeight * 0.75;
    const smallCover = this.covers.sheet.cellHeight * 0.75;
    for (const volume of this.volumes) {
      if (!volume?.visible) continue;
      const { size, pose } = volume;
      sphere.center.copy(pose.position);
      sphere.center.y += size.height / 2;
      sphere.radius = size.height * 0.75;
      if (!this.frustum.intersectsSphere(sphere)) continue;
      const pixels = (focal * size.height) / Math.max(sphere.center.distanceTo(eye), 1);
      if (pixels > LEGIBLE_PIXELS && this.wardrobe.awaitsArt(volume.book))
        awaiting.push({ volume, pixels });
      if (pixels > NEAR_PIXELS) nearList.setX(nears++, volume.slot);
      else farList.setX(fars++, volume.slot);
      if (volume.facing || volume === this.wanted) {
        if (pixels > smallCover || volume === this.wanted) covers.push({ volume, pixels });
      }
      if (!volume.facing && pixels > small) spines.push({ volume, pixels });
    }
    near.geometry.instanceCount = nears;
    far.geometry.instanceCount = fars;
    nearList.needsUpdate = farList.needsUpdate = true;
    // Pictures decide the colours of a spine too, so those of all books in view are fetched, largest first.
    awaiting.sort((a, b) => b.pixels - a.pixels);
    for (const { volume } of awaiting) this.fetch(volume);
    this.share(this.nearSpines, spines);
    this.share(this.nearCovers, covers, this.wanted);
  }

  /**
   * Gives the largest books on screen a cell in a sheet, in place of those out of use for longest. Where one
   * book may be asked for in particular a cell is kept for it, so that the others do not change with it.
   */
  private share(
    t: Tier,
    wanted: { volume: Volume; pixels: number }[],
    favourite?: Volume | null,
  ): void {
    wanted.sort((a, b) => b.pixels - a.pixels);
    const places = t.sheet.capacity - (favourite === undefined ? 0 : 1);
    const extra = wanted.slice(places).filter(({ volume }) => volume === favourite);
    wanted.length = Math.min(wanted.length, places);
    wanted.push(...extra);
    const missing: Volume[] = [];
    for (const { volume } of wanted) {
      const held = t.cells.get(volume);
      if (held) held.used = this.tick;
      else missing.push(volume);
    }
    if (!missing.length) return;
    const idle = [...t.cells]
      .filter(([, held]) => held.used !== this.tick)
      .sort((a, b) => b[1].used - a[1].used);
    for (const volume of missing) {
      if (!t.free.length) {
        const oldest = idle.pop();
        if (!oldest) return;
        release(t, oldest[0]);
        if (t === this.nearSpines) this.data[oldest[0].slot * STRIDE + 29] = 0;
        else if (!this.restoreSmallCover(oldest[0])) this.uncover(oldest[0]);
        this.touched = true;
      }
      t.cells.set(volume, { cell: t.free.pop()!, ready: false, fade: 0, used: this.tick });
      this.queue.push({ tier: t, volume });
    }
  }

  private restoreSmallCover(volume: Volume): boolean {
    const small = this.covers.cells.get(volume);
    if (!small?.ready) return false;
    const at = volume.slot * STRIDE;
    this.covers.sheet.rect(small.cell, this.data, at + 24);
    this.data[at + 26]! *= -1;
    this.appear(volume);
    return true;
  }

  private appear(volume: Volume): void {
    if (volume.covered < 1) this.appearing.add(volume);
    this.data[volume.slot * STRIDE + 30] = Math.max(volume.covered, 0.001);
  }

  private paint(renderer: WebGLRenderer): boolean {
    if (!this.busy) return false;
    const budget = this.hurried ? 0 : this.unpainted.size > 40 ? FIRST_PAINT_MS : PAINT_MS;
    const start = performance.now();
    let painted = false;
    do {
      if (this.job && !this.job.isWanted()) this.job = null;
      this.job ??= this.nextJob(renderer);
      if (!this.job) break;
      if (!this.job.steps.next().done) continue;
      this.job.finish();
      this.job = null;
      painted = true;
    } while (performance.now() - start < budget);
    if (!painted) return false;
    this.spines.flush(renderer);
    this.covers.sheet.flush(renderer);
    this.nearSpines.sheet.flush(renderer);
    this.nearCovers.sheet.flush(renderer);
    this.touched = true;
    return true;
  }

  /** What to paint next. It stays on its list until it is finished, so that nothing is lost if it is given up. */
  private nextJob(renderer: WebGLRenderer): Job | null {
    for (const volume of this.unpainted) {
      const at = volume.slot * STRIDE;
      const finish = () => {
        this.unpainted.delete(volume);
        this.data[at + 28] = this.changes.has(volume) ? 0.001 : 1;
      };
      if (volume.slot < this.spines.capacity) {
        return this.begin(renderer, volume, 'spine', this.spines, volume.slot, {
          isWanted: () => this.unpainted.has(volume),
          finish: () => {
            this.spines.rect(volume.slot, this.data, at + 16);
            finish();
          },
        });
      }
      this.unpainted.delete(volume);
    }
    for (const volume of this.uncovered) {
      if (this.awaitsRepaint(volume) || !this.isPaintable(volume)) continue;
      const t = this.covers;
      const cell = t.free.at(-1);
      if (cell === undefined) {
        this.uncovered.delete(volume);
        continue;
      }
      return this.begin(renderer, volume, 'front', t.sheet, cell, {
        isWanted: () => t === this.covers && this.uncovered.has(volume) && t.free.at(-1) === cell,
        finish: () => {
          this.uncovered.delete(volume);
          t.free.pop();
          t.cells.set(volume, { cell, ready: true, fade: 1, used: this.tick });
          if (!this.nearCovers.cells.get(volume)?.ready) this.restoreSmallCover(volume);
        },
      });
    }
    // Large cells wait until the small ones are done.
    for (let i = 0; i < this.queue.length;) {
      const { tier: t, volume } = this.queue[i]!;
      const held = t.cells.get(volume);
      if (!held || held.ready) {
        this.queue.splice(i, 1);
        continue;
      }
      if (this.awaitsRepaint(volume) || !this.isPaintable(volume)) {
        i++;
        continue;
      }
      const panel = t === this.nearSpines ? 'spine' : 'front';
      return this.begin(renderer, volume, panel, t.sheet, held.cell, {
        isWanted: () => t.cells.get(volume) === held && !held.ready && !this.awaitsRepaint(volume),
        // Its entry in the queue goes when it is next looked at.
        finish: () => {
          held.ready = true;
          const at = volume.slot * STRIDE;
          if (panel === 'spine') {
            t.sheet.rect(held.cell, this.data, at + 20);
            this.data[at + 29] = 0;
          } else {
            t.sheet.rect(held.cell, this.data, at + 24);
            held.fade = 1;
            this.appear(volume);
          }
        },
      });
    }
    return null;
  }

  private begin(
    renderer: WebGLRenderer,
    volume: Volume,
    panel: 'front' | 'spine',
    sheet: Sheet,
    cell: number,
    { isWanted, finish }: Pick<Job, 'isWanted' | 'finish'>,
  ): Job {
    const { book, size } = volume;
    const design = this.wardrobe.look(book, size);
    const illustrated = this.wardrobe.isPaintable(book);
    return {
      steps: sheet.paintSteps(renderer, cell, (ctx, area) =>
        this.wardrobe.paint(panel, ctx, area, book, size),
      ),
      // The book may have left, or been given another design or lost its pictures, while it was being painted.
      isWanted: () =>
        this.volumes[volume.slot] === volume &&
        volume.book === book &&
        this.wardrobe.isPaintable(book) === illustrated &&
        this.wardrobe.look(book, size) === design &&
        isWanted(),
      finish,
    };
  }

  /** Brings lettering and covers in gradually, so that nothing snaps into focus. */
  private fade(dt: number): boolean {
    let changed = this.changes.size > 0 || this.appearing.size > 0;
    for (const volume of this.appearing) {
      volume.covered = Math.min(1, volume.covered + dt * FADE);
      this.data[volume.slot * STRIDE + 30] = volume.covered;
      if (volume.covered === 1) this.appearing.delete(volume);
    }
    for (const [volume, held] of this.nearSpines.cells) {
      if (!held.ready || held.fade >= 1) continue;
      held.fade = Math.min(1, held.fade + dt * FADE);
      this.data[volume.slot * STRIDE + 29] = held.fade;
      changed = true;
    }
    for (const [volume, change] of this.changes) this.advance(volume, change, dt);
    if (changed) this.touched = true;
    return changed;
  }

  private advance(volume: Volume, change: Change, dt: number): void {
    const at = volume.slot * STRIDE;
    if (change.time < CHANGE) {
      change.time = Math.min(CHANGE, change.time + dt);
      if (change.time === CHANGE) this.repaint(volume);
    } else if (!this.unpainted.has(volume)) {
      change.painted = true;
      change.time += dt;
    }
    const t = Math.min(1, change.time / (2 * CHANGE));
    this.color.lerpColors(change.from, change.to, t);
    this.data.set([this.color.r, this.color.g, this.color.b], at + 12);
    this.data[at + 28] = Math.max(0.001, Math.abs(2 * t - 1));
    if (!change.painted) {
      this.data[at + 29] = Math.min(this.data[at + 29]!, Math.max(0, 1 - 2 * t));
      this.data[at + 30] = Math.min(this.data[at + 30]!, Math.max(0, 1 - 2 * t));
    }
    if (t === 1) this.changes.delete(volume);
  }

  /** Discards what was painted of the old design. */
  private repaint(volume: Volume): void {
    const { binding } = this.wardrobe.look(volume.book, volume.size);
    this.data[volume.slot * STRIDE + 3] = BINDINGS[binding];
    this.unpainted.add(volume);
    this.uncover(volume);
    release(this.covers, volume);
    if (volume.facing) this.uncovered.add(volume);
    for (const t of [this.nearSpines, this.nearCovers]) {
      const held = t.cells.get(volume);
      if (!held?.ready) continue;
      Object.assign(held, { ready: false, fade: 0 });
      this.queue.push({ tier: t, volume });
    }
  }

  /** Whether a new design is on its way in, so that a cover painted now would be painted over. */
  private awaitsRepaint(volume: Volume): boolean {
    return this.changes.get(volume)?.painted === false;
  }

  /** Whether a panel can be drawn. Starts to fetch its pictures if not. */
  private isPaintable(volume: Volume): boolean {
    if (this.wardrobe.isPaintable(volume.book)) return true;
    this.fetch(volume);
    return false;
  }

  private fetch(volume: Volume): void {
    const { book, size } = volume;
    if (this.loading.has(volume)) return;
    this.loading.add(volume);
    const first = this.wardrobe.awaitsArt(book);
    const before = new Color(this.wardrobe.look(book, size).palette.accent);
    void this.wardrobe.load(book, size).then(() => {
      this.loading.delete(volume);
      if (!first || this.volumes[volume.slot] !== volume || volume.book !== book) return;
      const to = new Color(this.wardrobe.look(book, size).palette.accent);
      this.changes.set(volume, { time: 0, painted: false, from: before, to });
    });
  }
}

function instanced(shape: BufferGeometry, capacity: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(shape.getIndex());
  for (const [name, attribute] of Object.entries(shape.attributes)) {
    geometry.setAttribute(name, attribute as never);
  }
  const books = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  books.setUsage(DynamicDrawUsage);
  geometry.setAttribute('book', books);
  geometry.instanceCount = 0;
  return geometry;
}

const tier = (sheet: Sheet): Tier => ({
  sheet,
  cells: new Map(),
  free: Array.from({ length: sheet.capacity }, (_, i) => sheet.capacity - 1 - i),
});

function release(t: Tier, volume: Volume): void {
  const held = t.cells.get(volume);
  if (!held) return;
  t.cells.delete(volume);
  t.free.push(held.cell);
}

/** A cell for every cover on show; smaller cells when there are many. */
function coverSheet(count: number): Sheet {
  if (count <= 320) return new Sheet(192, 288, Math.max(8, count));
  if (count <= 1300) return new Sheet(112, 168, count);
  return new Sheet(64, 96, Math.min(count, 2688));
}
