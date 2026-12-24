import type { BookSize, ShelfBook } from '@turner/core';
import {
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
}

const STRIDE = TEXELS * 4;
/** Fade between resolutions, per second. */
const FADE = 5;
/** Time per frame for painting, ms; more while a library first appears. */
const PAINT_MS = 5;
const FIRST_PAINT_MS = 14;
/** On-screen height in device pixels from which bevels and headbands are worth drawing. */
const NEAR_PIXELS = 150;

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
  /** Set when a shadow somewhere has changed. */
  shadowsChanged = true;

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
  private readonly loading = new Set<Volume>();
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
    this.casters = new Mesh(boxes, bookShadowMaterial(this.uniforms.books));
    this.casters.customDepthMaterial = this.casters.material as never;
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
    for (const t of [this.covers, this.nearSpines, this.nearCovers]) release(t, volume);
    this.touched = this.shadowsChanged = true;
  }

  /** Applies a change of book, size or colours. */
  redress(volume: Volume): void {
    const { palette, binding, seed } = this.wardrobe.look(volume.book);
    const at = volume.slot * STRIDE;
    this.data[at + 3] = binding === 'cloth' ? 0 : binding === 'jacket' ? 1 : 2;
    this.color.set(palette.accent);
    this.data.set([this.color.r, this.color.g, this.color.b, seed], at + 12);
    this.unpainted.add(volume);
    for (const t of [this.covers, this.nearSpines, this.nearCovers]) release(t, volume);
    this.data[at + 29] = this.data[at + 30] = 0;
    if (volume.facing) this.uncovered.add(volume);
    this.place(volume);
  }

  /** Copies a book's pose and state to the shader. */
  place(volume: Volume): void {
    const { pose, size, slot } = volume;
    const { data } = this;
    const at = slot * STRIDE;
    const scale = volume.visible ? 1 : 0;
    pose.position.toArray(data, at);
    pose.quaternion.toArray(data, at + 4);
    data[at + 8] = size.thickness * scale;
    data[at + 9] = size.height * scale;
    data[at + 10] = size.width * scale;
    data[at + 11] = volume.shelter;
    data[at + 31] = volume.clearance;
    this.touched = this.shadowsChanged = true;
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
      if (!this.nearCovers.cells.get(volume)?.ready) this.data[volume.slot * STRIDE + 30] = 0;
      if (volume.facing) this.uncovered.add(volume);
    }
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
      if (pixels > NEAR_PIXELS) nearList.setX(nears++, volume.slot);
      else farList.setX(fars++, volume.slot);
      if (volume.facing || volume === this.wanted) {
        if (pixels > smallCover || volume === this.wanted)
          covers.push({ volume, pixels: volume === this.wanted ? 1e9 : pixels });
      }
      if (!volume.facing && pixels > small) spines.push({ volume, pixels });
    }
    near.geometry.instanceCount = nears;
    far.geometry.instanceCount = fars;
    nearList.needsUpdate = farList.needsUpdate = true;
    this.share(this.nearSpines, spines);
    this.share(this.nearCovers, covers);
  }

  /** Gives the largest books on screen a cell in a sheet, in place of those out of use for longest. */
  private share(t: Tier, wanted: { volume: Volume; pixels: number }[]): void {
    wanted.sort((a, b) => b.pixels - a.pixels);
    wanted.length = Math.min(wanted.length, t.sheet.capacity);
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
        this.data[oldest[0].slot * STRIDE + (t === this.nearSpines ? 29 : 30)] = 0;
        if (t === this.nearCovers) this.restoreSmallCover(oldest[0]);
        this.touched = true;
      }
      t.cells.set(volume, { cell: t.free.pop()!, ready: false, fade: 0, used: this.tick });
      this.queue.push({ tier: t, volume });
    }
  }

  private restoreSmallCover(volume: Volume): void {
    const small = this.covers.cells.get(volume);
    if (!small?.ready) return;
    const at = volume.slot * STRIDE;
    this.covers.sheet.rect(small.cell, this.data, at + 24);
    this.data[at + 26]! *= -1;
    this.data[at + 30] = 1;
  }

  private paint(renderer: WebGLRenderer): boolean {
    if (!this.busy) return false;
    const budget = this.unpainted.size > 40 ? FIRST_PAINT_MS : PAINT_MS;
    const start = performance.now();
    const spent = () => performance.now() - start > budget;
    let painted = false;

    for (const volume of this.unpainted) {
      if (painted && spent()) break;
      this.unpainted.delete(volume);
      const at = volume.slot * STRIDE;
      if (volume.slot < this.spines.capacity) {
        this.spines.paint(renderer, volume.slot, this.drawSpine(volume));
        this.spines.rect(volume.slot, this.data, at + 16);
        this.data[at + 28] = 1;
      }
      painted = true;
    }
    for (const volume of this.uncovered) {
      if (painted && spent()) break;
      if (!this.artReady(volume)) continue;
      this.uncovered.delete(volume);
      const t = this.covers;
      if (!t.free.length) continue;
      const held = { cell: t.free.pop()!, ready: true, fade: 1, used: this.tick };
      t.cells.set(volume, held);
      t.sheet.paint(renderer, held.cell, this.drawFront(volume));
      if (!this.nearCovers.cells.get(volume)?.ready) this.restoreSmallCover(volume);
      painted = true;
    }
    // Large cells wait until the small ones are done, and until fast movement is over.
    for (let i = 0; i < this.queue.length && !(painted && spent());) {
      const { tier: t, volume } = this.queue[i]!;
      const held = t.cells.get(volume);
      if (!held || held.ready) {
        this.queue.splice(i, 1);
        continue;
      }
      if (t === this.nearCovers && !this.artReady(volume)) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      t.sheet.paint(
        renderer,
        held.cell,
        t === this.nearSpines ? this.drawSpine(volume) : this.drawFront(volume),
      );
      held.ready = true;
      const at = volume.slot * STRIDE;
      if (t === this.nearSpines) {
        t.sheet.rect(held.cell, this.data, at + 20);
        this.data[at + 29] = 0;
      } else {
        t.sheet.rect(held.cell, this.data, at + 24);
        held.fade = 1;
        this.data[at + 30] = 1;
      }
      painted = true;
    }
    if (!painted) return false;
    this.spines.flush(renderer);
    this.covers.sheet.flush(renderer);
    this.nearSpines.sheet.flush(renderer);
    this.nearCovers.sheet.flush(renderer);
    this.touched = true;
    return true;
  }

  /** Brings large spines in gradually, so that no lettering snaps into focus. */
  private fade(dt: number): boolean {
    let changed = false;
    for (const [volume, held] of this.nearSpines.cells) {
      if (!held.ready || held.fade >= 1) continue;
      held.fade = Math.min(1, held.fade + dt * FADE);
      this.data[volume.slot * STRIDE + 29] = held.fade;
      changed = true;
    }
    if (changed) this.touched = true;
    return changed;
  }

  /** Whether a cover can be drawn. Starts to fetch its artwork if not. */
  private artReady(volume: Volume): boolean {
    const { book, size } = volume;
    if (!this.wardrobe.hasArt(book) || this.wardrobe.peek(book) !== undefined) return true;
    if (!this.loading.has(volume)) {
      this.loading.add(volume);
      const before = this.wardrobe.look(book).palette.accent;
      void this.wardrobe.load(book, size).then((art) => {
        this.loading.delete(volume);
        if (this.volumes[volume.slot] !== volume || !art) return;
        const look = this.wardrobe.look(book);
        if (art.spine || look.palette.accent !== before) {
          // The spine follows the colours of the front.
          this.color.set(look.palette.accent);
          this.data.set([this.color.r, this.color.g, this.color.b], volume.slot * STRIDE + 12);
          this.data[volume.slot * STRIDE + 3] = 1;
          this.unpainted.add(volume);
          const held = this.nearSpines.cells.get(volume);
          if (held) {
            held.ready = false;
            held.fade = 0;
            this.queue.push({ tier: this.nearSpines, volume });
          }
          this.touched = true;
        }
      });
    }
    return false;
  }

  private drawSpine =
    ({ book, size }: Volume) =>
    (ctx: Context2D, area: Rect) =>
      this.wardrobe.spine(ctx, area, book, size);

  private drawFront =
    ({ book, size }: Volume) =>
    (ctx: Context2D, area: Rect) =>
      this.wardrobe.front(ctx, area, book, size);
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
