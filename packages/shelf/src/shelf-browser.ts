import type { BookSize } from '@turner/core';
import {
  EventDispatcher,
  MathUtils,
  Matrix4,
  type PerspectiveCamera,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from 'three';
import { measure } from './joinery.ts';
import { smooth } from './motion.ts';
import { Spring } from '@turner/scene';
import { type Pose, pose } from './pose.ts';
import type { ShelfScene, TakenBook } from './shelf-scene.ts';

export interface ShelfBrowserOptions {
  shelf: ShelfScene;
  camera: PerspectiveCamera;
  /** Receives pointer and keyboard input. */
  element: HTMLElement;
  /** Called when a book is chosen, in place of taking it from the shelf. */
  onSelect?: (bookId: string) => void;
}

export interface BrowserEventMap {
  /** The reader wants to be rid of the book in the hand: Escape, or a click beside it. */
  dismiss: object;
  viewchange: { view: BrowserView };
}

/** `library`: all of it, from a distance. `shelves`: before the bookcases. */
export type BrowserView = 'library' | 'shelves';

const FIELD_OF_VIEW = 34;
/** Pixels of screen for a centimetre of shelf at which spines are comfortably read. */
const READABLE = 3.6;
/** Smallest height of view, cm. */
const CLOSEST = 36;
/**
 * Least size on screen, in CSS pixels, at which a click takes a book; one on a smaller book brings it closer.
 * A fingertip needs more room than a mouse, which also shows what it points at.
 */
const TAKEABLE = { height: 44, mouse: 2.5, finger: 7 };
/** Travel in pixels that turns a click into a drag. */
const DRAG = 6;
/** Time for a flick to lose 63% of its speed, seconds. */
const GLIDE = 0.42;
const TRAVEL_SECONDS = 1.7;

/**
 * Moves the reader along the shelves. The camera faces one run of bookcases squarely, like someone walking
 * past them, and is described by where it looks and how much of the shelves it takes in.
 */
export class ShelfBrowser extends EventDispatcher<BrowserEventMap> {
  enabled = true;
  private readonly shelf: ShelfScene;
  private readonly camera: PerspectiveCamera;
  private readonly element: HTMLElement;
  private readonly onSelect: ((bookId: string) => void) | undefined;
  private readonly abort = new AbortController();

  private mode: BrowserView = 'shelves';
  private run = 0;
  /** Along the run from its middle, cm; height above the floor; height of view. */
  private readonly along = new Spring(0);
  private readonly height = new Spring(100);
  private readonly extent = new Spring(200);
  private readonly drift = { along: 0, height: 0 };
  private readonly sway = { x: new Spring(0), y: new Spring(0) };
  /** On the way between two runs, or to and from the view of everything. */
  private journey: { from: Pose; time: number; lift: number } | null = null;

  private viewport = { width: 1, height: 1 };
  private readonly pointers = new Map<number, Vector2>();
  private pressed: { at: Vector2; moved: boolean; last: number } | null = null;
  private pinch = 0;
  private readonly pointer = new Vector2();
  private pointing = false;
  private pointed = false;
  private readonly raycaster = new Raycaster();
  private held: { id: string; taken: TakenBook } | null = null;
  private layout: unknown = null;

  constructor(options: ShelfBrowserOptions) {
    super();
    this.shelf = options.shelf;
    this.camera = options.camera;
    this.element = options.element;
    this.onSelect = options.onSelect;
    this.camera.fov = FIELD_OF_VIEW;
    if (!this.element.hasAttribute('tabindex')) this.element.tabIndex = 0;
    this.element.style.touchAction = 'none';
    this.listen();
    this.resize();
    this.home(true);
  }

  get view(): BrowserView {
    return this.mode;
  }

  /** The book in the hand, if this browser took it. */
  get taken(): TakenBook | null {
    return this.held?.taken ?? null;
  }

  /** Fits the views to the element. */
  resize(): void {
    this.viewport = {
      width: Math.max(1, this.element.clientWidth),
      height: Math.max(1, this.element.clientHeight),
    };
    const aspect = this.viewport.width / this.viewport.height;
    if (aspect === this.camera.aspect) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.clamp();
    this.extent.snap();
    this.along.snap();
    this.height.snap();
  }

  /** The first view: a whole bookcase where there is room for it to be read, or its upper shelves. */
  home(immediate = false): void {
    this.layout = this.shelf.arrangement.bookcases;
    const run = this.shelf.runs[0];
    this.mode = 'shelves';
    this.run = 0;
    const width = run?.width ?? 100;
    // Begin with the first bookcase, or in the middle of a wall that is seen whole.
    this.extent.goal = this.reading();
    const seen = this.extent.goal * this.camera.aspect;
    this.along.goal = seen > width ? 0 : (seen - width) / 2 - 8;
    this.height.goal = this.top;
    this.go(immediate);
  }

  /** Steps back to see the whole library. */
  overview(immediate = false): void {
    if (this.mode === 'library') return;
    this.mode = 'library';
    this.go(immediate);
  }

  /** Comes up to a bookcase, at a height that suits it or at the given one. */
  approach(
    bookcase: number,
    options: { height?: number; extent?: number; immediate?: boolean } = {},
  ): void {
    const { runs } = this.shelf;
    const run = runs.findIndex((each) => each.cases.includes(bookcase));
    if (run < 0) return;
    const elsewhere = run !== this.run || this.mode === 'library';
    this.run = run;
    this.mode = 'shelves';
    this.extent.goal = options.extent ?? this.reading();
    this.along.goal = this.positionOf(bookcase);
    this.height.goal = options.height ?? this.top;
    this.drift.along = this.drift.height = 0;
    if (elsewhere || options.immediate) this.go(options.immediate ?? false);
    else this.clamp();
  }

  /** Brings a book into view. */
  show(bookId: string, options: { immediate?: boolean } = {}): void {
    const placement = this.shelf.placement(bookId);
    if (!placement) return;
    this.approach(placement.bookcase, {
      height: placement.y + placement.size.height / 2,
      extent: Math.min(this.reading(), this.close()),
      ...options,
    });
    this.along.goal = this.positionOf(placement.bookcase) + placement.x;
    this.clamp();
    if (options.immediate) this.along.snap();
  }

  /**
   * Where a book is held up to the camera, in world space and a standing book's axes: its cover turned to
   * the reader, a little of the spine showing.
   */
  presentation(size: BookSize): Pose {
    const camera = this.standpoint(pose());
    const spread = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(
      size.height / (0.62 * 2 * spread),
      size.width / (0.66 * 2 * spread * this.camera.aspect),
    );
    const quaternion = new Quaternion()
      .setFromAxisAngle(UP, 0.3)
      .premultiply(new Quaternion().setFromAxisAngle(ACROSS, -0.05))
      .multiply(FACING)
      .premultiply(camera.quaternion);
    const position = new Vector3(0, -size.height / 2, 0)
      .applyQuaternion(quaternion)
      .add(new Vector3(0, 0, -distance).applyQuaternion(camera.quaternion))
      .add(camera.position);
    return { position, quaternion };
  }

  /** Takes a book from the shelf and holds it up. With `immediate` it is there in the next frame. */
  take(bookId: string, options: { immediate?: boolean } = {}): TakenBook {
    const placement = this.shelf.placement(bookId);
    if (placement) {
      // Far enough back for the book to come out in front of the reader.
      const { size } = placement;
      const spread = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
      const room = size.height / (0.62 * 2 * spread) + size.width + 12;
      this.extent.goal = Math.max(this.extent.goal, room * 2 * spread);
      this.clamp();
      if (options.immediate)
        for (const spring of [this.extent, this.along, this.height]) spring.snap();
    }
    this.drift.along = this.drift.height = 0;
    const to = this.presentation(placement?.size ?? { width: 14, height: 21, thickness: 3 });
    const taken = this.shelf.take(bookId, { to, ...options });
    this.held = { id: bookId, taken };
    return taken;
  }

  /** Returns the book in the hand to the shelf. */
  async putBack(from?: Pose): Promise<void> {
    if (!this.held) return;
    const { id } = this.held;
    this.held = null;
    await this.shelf.putBack(id, from ? { from } : {});
  }

  /** Moves the camera. Call once a frame, before `ShelfScene.update`. Returns true if it moved. */
  update(dt: number): boolean {
    const step = Math.min(dt, 0.1);
    if (this.layout !== this.shelf.arrangement.bookcases) {
      this.layout = this.shelf.arrangement.bookcases;
      this.run = Math.min(this.run, Math.max(0, this.shelf.runs.length - 1));
      this.clamp();
    }
    const before = new Matrix4().copy(this.camera.matrix);

    if (!this.pressed?.moved) {
      const { drift } = this;
      const decay = Math.exp(-step / GLIDE);
      if (Math.abs(drift.along) + Math.abs(drift.height) > 0.5) {
        this.along.goal += drift.along * step;
        this.height.goal += drift.height * step;
        drift.along *= decay;
        drift.height *= decay;
      } else drift.along = drift.height = 0;
      this.clamp();
    }
    // In the hand the shelves follow the pointer closely; let go, they coast.
    const rate = this.pressed?.moved ? 28 : 7;
    this.along.step(step, rate);
    this.height.step(step, rate);
    this.extent.step(step, 5);
    const calm = this.shelf.reducedMotion || this.held !== null;
    this.sway.x.goal = calm || !this.pointing ? 0 : this.pointer.x;
    this.sway.y.goal = calm || !this.pointing ? 0 : this.pointer.y;
    this.sway.x.step(step, 2.2);
    this.sway.y.step(step, 2.2);
    // It would creep on for many seconds, and every picture would be drawn for nothing.
    for (const sway of [this.sway.x, this.sway.y])
      if (Math.abs(sway.value - sway.goal) < 0.001 && Math.abs(sway.velocity) < 0.005) sway.snap();

    const { camera } = this;
    const at = this.standpoint(pose(), true);
    if (this.journey) {
      const { from, lift } = this.journey;
      this.journey.time += step;
      const t = smooth(this.journey.time / TRAVEL_SECONDS);
      at.position.lerpVectors(from.position, at.position, t);
      at.position.y += lift * 4 * t * (1 - t);
      at.quaternion.slerpQuaternions(from.quaternion, at.quaternion, smooth(t));
      if (this.journey.time >= TRAVEL_SECONDS) this.journey = null;
    }
    camera.position.copy(at.position);
    camera.quaternion.copy(at.quaternion);
    camera.near = 4;
    camera.far = 6000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    if (this.pointed && !this.pressed && !this.held && this.enabled) {
      this.pointed = false;
      this.point();
    }
    return !before.equals(camera.matrix);
  }

  dispose(): void {
    this.abort.abort();
  }

  /** Middle of the highest view that still shows the cornice. */
  private get top(): number {
    return this.metrics.height;
  }

  private get metrics() {
    return measure(this.shelf.arrangement.spec);
  }

  /** Height of view at which a whole bookcase shows, if its spines can then still be read. */
  private reading(): number {
    const { height, width } = this.metrics;
    const legible = this.viewport.height / READABLE;
    // No narrower than a bookcase.
    const across = (width * 1.08) / this.camera.aspect;
    return Math.max(this.close(), across, Math.min(height * 1.15, legible));
  }

  /** Height of view for a couple of shelves. */
  private close(): number {
    const { spec } = this.shelf.arrangement;
    const pitch = spec.shelfHeights[0]! + spec.board;
    return Math.max(pitch * 1.9, (this.metrics.width * 0.62) / this.camera.aspect);
  }

  /** The most that can be seen of a run without backing into the shelves behind. */
  private widest(): number {
    const run = this.shelf.runs[this.run];
    if (!run) return 300;
    const spread = 2 * Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const { height } = this.metrics;
    const all = Math.max(height * 1.25, (run.width * 1.12) / this.camera.aspect);
    return Math.min(all, 1100 * spread, this.shelf.clearance(run) * spread);
  }

  private clamp(): void {
    const run = this.shelf.runs[this.run];
    if (!run) return;
    const { extent, along, height } = this;
    extent.goal = MathUtils.clamp(extent.goal, CLOSEST, this.widest());
    const across = extent.goal * this.camera.aspect;
    const sideways = Math.max(0, (run.width - across) / 2 + 10);
    along.goal = MathUtils.clamp(along.goal, -sideways, sideways);
    const top = this.metrics.height;
    const margin = extent.goal * 0.04;
    const [low, high] = [extent.goal / 2 - margin, top + margin - extent.goal / 2];
    // A bookcase lower than the view stands toward the foot of it, not in mid-air.
    height.goal =
      low < high ? MathUtils.clamp(height.goal, low, high) : top / 2 + (low - high) * 0.1;
  }

  /** Where the camera stands for the current view. */
  private standpoint(out: Pose, live = false): Pose {
    const run = this.shelf.runs[this.run];
    const { height: tall, depth } = this.metrics;
    const matrix = new Matrix4();
    if (this.mode === 'library') {
      this.overlook(out);
    } else if (run) {
      const read = (spring: Spring) => (live ? spring.value : spring.goal);
      const extent = read(this.extent);
      const distance = extent / (2 * Math.tan(MathUtils.degToRad(this.camera.fov / 2)));
      const height = read(this.height);
      // Low shelves are looked down on; a tall bookcase is met at eye level, its uprights parallel.
      const rise = distance * 0.2 * (1 - smooth((height - 35) / 70));
      const target = new Vector3(read(this.along), height, depth);
      const eye = target.clone();
      eye.z += distance;
      eye.y += rise;
      if (live) {
        eye.x += this.sway.x.value * distance * 0.028;
        eye.y += this.sway.y.value * distance * 0.014;
        // The body follows a moment after the eyes.
        eye.x -= MathUtils.clamp(this.along.velocity * 0.05, -distance * 0.09, distance * 0.09);
      }
      matrix.makeRotationY(run.rotation).setPosition(run.x, 0, run.z);
      eye.applyMatrix4(matrix);
      target.applyMatrix4(matrix);
      out.position.copy(eye);
      out.quaternion.setFromRotationMatrix(matrix.lookAt(eye, target, UP));
    } else out.position.set(0, tall / 2, 300);
    const { object } = this.shelf;
    object.updateWorldMatrix(true, false);
    object.localToWorld(out.position);
    out.quaternion.premultiply(object.getWorldQuaternion(new Quaternion()));
    return out;
  }

  /** Stands back from everything: squarely before one wall, or above the end of the aisles. */
  private overlook(out: Pose): void {
    const { runs } = this.shelf;
    const { height } = this.metrics;
    const spread = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const matrix = new Matrix4();
    if (runs.length <= 1) {
      const run = runs[0];
      const distance = Math.max(
        (height * 1.35) / (2 * spread),
        ((run?.width ?? 100) * 1.16) / (2 * spread * this.camera.aspect),
      );
      const target = new Vector3(run?.x ?? 0, height * 0.52, 0);
      const eye = new Vector3(target.x, height * 0.62 + distance * 0.05, distance + 24);
      out.position.copy(eye);
      out.quaternion.setFromRotationMatrix(matrix.lookAt(eye, target, UP));
      return;
    }
    const { minX, maxX, minZ, maxZ } = this.shelf.plan;
    const target = new Vector3((minX + maxX) / 2, height * 0.25, (minZ + maxZ) / 2);
    const size = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    const distance = (size * 1.02) / (spread * Math.min(1.25, this.camera.aspect));
    const eye = new Vector3(-0.42, 0.62, 0.66).normalize().multiplyScalar(distance).add(target);
    out.position.copy(eye);
    out.quaternion.setFromRotationMatrix(matrix.lookAt(eye, target, UP));
  }

  private go(immediate: boolean): void {
    this.clamp();
    const from = pose();
    from.position.copy(this.camera.position);
    from.quaternion.copy(this.camera.quaternion);
    this.along.snap();
    this.height.snap();
    this.extent.snap();
    this.drift.along = this.drift.height = 0;
    const to = this.standpoint(pose());
    const far = from.position.distanceTo(to.position);
    // Between rows the way leads over the top of the bookcases.
    const low = Math.min(from.position.y, to.position.y) < this.metrics.height;
    const lift =
      this.shelf.runs.length > 1 && this.mode === 'shelves' && low ? Math.min(160, far * 0.3) : 0;
    this.journey = immediate || this.shelf.reducedMotion ? null : { from, time: 0, lift };
    this.dispatchEvent({ type: 'viewchange', view: this.mode });
  }

  private positionOf(bookcase: number): number {
    const run = this.shelf.runs.find((each) => each.cases.includes(bookcase));
    const place = this.shelf.arrangement.bookcases.find((each) => each.index === bookcase);
    if (!run || !place) return 0;
    return (place.x - run.x) * Math.cos(run.rotation) - (place.z - run.z) * Math.sin(run.rotation);
  }

  private aim(): void {
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  private point(): void {
    if (!this.pointing || this.mode === 'library') {
      this.shelf.hover(null);
      this.element.style.cursor = this.mode === 'library' ? 'pointer' : '';
      return;
    }
    this.aim();
    const id = this.shelf.pick(this.raycaster);
    this.shelf.hover(id);
    this.element.style.cursor = id ? 'pointer' : 'grab';
  }

  private choose(bookId: string): void {
    if (this.onSelect) this.onSelect(bookId);
    else this.take(bookId);
  }

  private dismiss(): void {
    this.dispatchEvent({ type: 'dismiss' });
    if (!this.onSelect) void this.putBack();
  }

  private click(): void {
    if (this.held) {
      this.aim();
      if (this.shelf.pick(this.raycaster) !== this.held.id) this.dismiss();
      return;
    }
    this.aim();
    const id = this.shelf.pick(this.raycaster);
    if (id && this.mode === 'shelves' && this.isTakeable(id)) {
      this.choose(id);
      return;
    }
    const bookcase = this.shelf.pickBookcase(this.raycaster);
    if (bookcase === null) return;
    if (this.mode === 'library') {
      this.approach(bookcase);
      return;
    }
    // At the shelves already: a click between the books brings that part nearer.
    const placement = id ? this.shelf.placement(id)! : null;
    if (this.extent.goal > this.close() * 1.15) {
      const height = placement
        ? placement.y + placement.size.height / 2
        : this.height.goal + (this.pointer.y * this.extent.goal) / 2;
      this.approach(bookcase, { height, extent: Math.min(this.reading(), this.close()) });
    } else if (placement) this.choose(placement.bookId);
  }

  private isTakeable(bookId: string): boolean {
    const { size, display } = this.shelf.placement(bookId)!;
    const scale = this.viewport.height / this.extent.value;
    const across = display === 'cover' ? size.width : size.thickness;
    return (
      size.height * scale >= TAKEABLE.height &&
      across * scale >= (this.pointing ? TAKEABLE.mouse : TAKEABLE.finger)
    );
  }

  /** Pans by centimetres. Past the end of a run it goes on to the next. */
  private pan(along: number, height: number): void {
    if (this.mode === 'library') return;
    this.along.goal += along;
    this.height.goal += height;
    this.drift.along = this.drift.height = 0;
    const wanted = this.along.goal;
    this.clamp();
    const over = wanted - this.along.goal;
    const next = this.shelf.runs[this.run + Math.sign(over)];
    if (Math.abs(over) < Math.abs(along) * 0.9 || !next || !along) return;
    const { extent } = this;
    const bookcase = over > 0 ? next.cases[0]! : next.cases.at(-1)!;
    this.approach(bookcase, { height: this.height.goal, extent: extent.goal });
  }

  private zoom(factor: number, around?: Vector2): void {
    if (this.mode === 'library') {
      if (factor >= 1) return;
      this.aim();
      const bookcase = this.shelf.pickBookcase(this.raycaster);
      this.approach(bookcase ?? this.shelf.runs[this.run]?.cases[0] ?? 0);
      return;
    }
    const { extent, along, height } = this;
    const before = extent.goal;
    if (factor > 1 && before >= this.widest() * 0.995) {
      if (this.shelf.runs.length > 1) this.overview();
      return;
    }
    extent.goal = MathUtils.clamp(before * factor, CLOSEST, this.widest());
    if (around) {
      // What is under the pointer stays there.
      const change = (before - extent.goal) / 2;
      along.goal += around.x * change * this.camera.aspect;
      height.goal += around.y * change;
    }
    this.clamp();
  }

  private place(event: { clientX: number; clientY: number }): Vector2 {
    const box = this.element.getBoundingClientRect();
    return new Vector2(event.clientX - box.left, event.clientY - box.top);
  }

  private track(at: Vector2): void {
    this.pointer.set((at.x / this.viewport.width) * 2 - 1, 1 - (at.y / this.viewport.height) * 2);
    this.pointed = true;
  }

  private listen(): void {
    const { element } = this;
    const { signal } = this.abort;
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
      options: AddEventListenerOptions = {},
    ) =>
      element.addEventListener(type, (event) => this.enabled && handler(event), {
        signal,
        ...options,
      });

    on('pointerdown', (event) => {
      if (event.button !== 0) return;
      const at = this.place(event);
      this.pointers.set(event.pointerId, at);
      this.track(at);
      this.drift.along = this.drift.height = 0;
      if (this.pointers.size === 1) {
        this.pressed = { at, moved: false, last: event.timeStamp };
      } else if (this.pressed) {
        this.pressed.moved = true;
        this.pinch = this.fingers();
      }
    });
    on('pointermove', (event) => {
      const at = this.place(event);
      const last = this.pointers.get(event.pointerId);
      this.pointing = event.pointerType === 'mouse';
      this.track(at);
      if (!last || !this.pressed) return;
      this.pointers.set(event.pointerId, at);
      if (this.held) {
        if (at.distanceTo(this.pressed.at) > DRAG) this.pressed.moved = true;
        return;
      }
      if (this.pointers.size > 1) {
        const apart = this.fingers();
        this.zoom(this.pinch / apart, this.pointer);
        this.pinch = apart;
        return;
      }
      if (!this.pressed.moved) {
        if (at.distanceTo(this.pressed.at) < DRAG) return;
        this.pressed.moved = true;
        this.shelf.hover(null);
        element.setPointerCapture(event.pointerId);
        element.style.cursor = 'grabbing';
        this.pressed.last = event.timeStamp;
        return;
      }
      if (this.mode === 'library') return;
      const scale = this.extent.value / this.viewport.height;
      const [dx, dy] = [(last.x - at.x) * scale, (at.y - last.y) * scale];
      const [x, y] = [this.along.goal + dx, this.height.goal + dy];
      this.along.goal = x;
      this.height.goal = y;
      this.clamp();
      // Beyond the end the shelves give a little, and spring back.
      this.along.goal += (x - this.along.goal) * 0.35;
      this.height.goal += (y - this.height.goal) * 0.35;
      const seconds = Math.max(0.004, (event.timeStamp - this.pressed.last) / 1000);
      this.pressed.last = event.timeStamp;
      const share = Math.min(1, seconds / 0.05);
      this.drift.along += (dx / seconds - this.drift.along) * share;
      this.drift.height += (dy / seconds - this.drift.height) * share;
    });
    const release = (event: PointerEvent, canceled: boolean) => {
      if (!this.pointers.delete(event.pointerId) || this.pointers.size || !this.pressed) return;
      const { moved, last } = this.pressed;
      this.pressed = null;
      this.pointed = true;
      if (!moved && !canceled) this.click();
      // Held still before letting go: no flick.
      if (event.timeStamp - last > 80) this.drift.along = this.drift.height = 0;
    };
    on('pointerup', (event) => release(event, false));
    on('pointercancel', (event) => release(event, true));
    on('pointerleave', () => {
      this.pointing = false;
      this.pointed = true;
    });

    on(
      'wheel',
      (event) => {
        if (this.held) return;
        this.track(this.place(event));
        const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 400 : 1;
        if (event.ctrlKey || event.metaKey || this.mode === 'library') {
          event.preventDefault();
          this.zoom(Math.exp(event.deltaY * unit * (event.ctrlKey ? 0.008 : 0.002)), this.pointer);
          return;
        }
        const scale = (this.extent.goal / this.viewport.height) * unit;
        const tall = this.metrics.height > this.extent.goal;
        const sideways = event.shiftKey || !tall;
        const dx = event.deltaX + (sideways ? event.deltaY : 0);
        const dy = sideways ? 0 : event.deltaY;
        const [x, y] = [this.along.goal, this.height.goal];
        this.along.goal += dx * scale;
        this.height.goal -= dy * scale;
        this.clamp();
        // At the end of the shelves the page around them may scroll on.
        if (this.along.goal !== x || this.height.goal !== y) event.preventDefault();
      },
      { passive: false },
    );

    on('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Escape') {
        if (this.held) this.dismiss();
        else if (this.mode === 'shelves') this.stepBack();
        return;
      }
      if (this.held) return;
      const stride = Math.min(this.extent.goal * this.camera.aspect * 0.4, 100);
      const { spec } = this.shelf.arrangement;
      const pitch = spec.shelfHeights[0]! + spec.board;
      const moves: Record<string, () => void> = {
        ArrowRight: () => this.pan(stride, 0),
        ArrowLeft: () => this.pan(-stride, 0),
        ArrowUp: () => this.pan(0, pitch),
        ArrowDown: () => this.pan(0, -pitch),
        '+': () => this.zoom(0.8),
        '=': () => this.zoom(0.8),
        '-': () => this.zoom(1.25),
        Enter: () => {
          this.pointer.set(0, 0);
          this.aim();
          if (this.mode === 'library') this.zoom(0.5);
          else {
            const id = this.shelf.pick(this.raycaster);
            if (id) this.choose(id);
          }
        },
      };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      move();
    });
  }

  /** From a couple of shelves to the bookcase, and from there to the whole library. */
  private stepBack(): void {
    const whole = Math.min(this.metrics.height * 1.15, this.widest());
    if (this.extent.goal < whole * 0.9) {
      this.extent.goal = whole;
      this.clamp();
    } else this.overview();
  }

  private fingers(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.max(1, a.distanceTo(b)) : 1;
  }
}

const UP = new Vector3(0, 1, 0);
const ACROSS = new Vector3(1, 0, 0);
/** From a standing book's axes, the front cover along +x, to a cover that faces +z. */
const FACING = new Quaternion().setFromAxisAngle(UP, -Math.PI / 2);
