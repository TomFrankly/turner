import type { BookSize } from '@turner/core';
import { Spring } from '@turner/scene';
import type { Pose } from '@turner/shelf';
import { pose } from '@turner/shelf/parts';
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
import { type CabinetScene, sameTarget } from './cabinet-scene.ts';
import { TRAY, type Viewport } from './layout.ts';
import type {
  CabinetBrowserEventMap,
  CabinetItem,
  CabinetPlace,
  CabinetTarget,
  TakenNotebook,
} from './types.ts';
import {
  distanceOf,
  drawerView,
  fanOverflow,
  fanView,
  FIELD_OF_VIEW,
  roomReach,
  roomView,
  standpoint,
  type View,
} from './views.ts';

export interface CabinetBrowserOptions {
  cabinet: CabinetScene;
  camera: PerspectiveCamera;
  /** Receives pointer and keyboard input. */
  element: HTMLElement;
  /** Called when a note is chosen, in place of taking it out. */
  onSelect?: (bookId: string, drawerId: string) => void;
}

/** Travel in pixels that turns a click into a drag, and a drag across into a swipe. */
const DRAG = 6;
const SWIPE = 56;
/** How far fingers spread or close, or a wheel turns with the control key, for a level up or down. */
const PINCH = Math.log(1.28);
/** Pause after which a wheel begins a new gesture, ms. Longer than between the events of a trackpad running out. */
const REST = 220;
/** Time for a flick to lose 63% of its speed, s. */
const GLIDE = 0.35;
/** Frequencies of the springs that move the camera, 1/s: in general, and while something is dragged. */
const RATE = 4.7;
const DRAGGED = 26;

const UP = new Vector3(0, 1, 0);
const ACROSS = new Vector3(1, 0, 0);
/** From a standing book's axes, the front cover along +x, to a cover that faces +z. */
const FACING = new Quaternion().setFromAxisAngle(UP, -Math.PI / 2);
const ROOM: CabinetPlace = { level: 'room' };

/** Moves the reader from the cabinets to a drawer and a folder, and back. Counterpart of `ShelfBrowser`. */
export class CabinetBrowser extends EventDispatcher<CabinetBrowserEventMap> {
  enabled = true;
  private readonly cabinet: CabinetScene;
  private readonly camera: PerspectiveCamera;
  private readonly element: HTMLElement;
  private readonly onSelect: CabinetBrowserOptions['onSelect'];
  private readonly abort = new AbortController();

  private at: CabinetPlace = ROOM;
  private viewport: Viewport = { width: 0, height: 0 };
  /** Along the wall in the room, along the drawer from its face, or down a fan, cm. */
  private along = 0;
  private drift = 0;
  private readonly view = {
    x: new Spring(0),
    y: new Spring(60),
    z: new Spring(64),
    pitch: new Spring(0),
    /** Logarithm, so that coming nearer looks as fast as backing away. */
    extent: new Spring(Math.log(200)),
  };
  private readonly sway = { x: new Spring(0), y: new Spring(0) };

  private readonly pointers = new Map<number, Vector2>();
  private pressed: { at: Vector2; moved: boolean; last: number } | null = null;
  private spread = 0;
  /** How far the present pinch or turn of the wheel has got, whether it has led anywhere, and when it was last felt. */
  private turned = 0;
  private stepped = false;
  private zoomed = 0;
  private readonly pointer = new Vector2();
  private pointing = false;
  private pointed = false;
  /** What the keyboard has got to. */
  private focused: CabinetTarget | null = null;
  private readonly raycaster = new Raycaster();
  private held: { id: string; taken: TakenNotebook } | null = null;
  private filing: unknown;

  constructor(options: CabinetBrowserOptions) {
    super();
    this.cabinet = options.cabinet;
    this.camera = options.camera;
    this.element = options.element;
    this.onSelect = options.onSelect;
    this.filing = this.cabinet.filing;
    this.camera.fov = FIELD_OF_VIEW;
    if (!this.element.hasAttribute('tabindex')) this.element.tabIndex = 0;
    this.element.style.touchAction = 'none';
    this.listen();
    this.resize();
    this.home(true);
  }

  get place(): CabinetPlace {
    return this.at;
  }

  /** The notebook in the hand, if this browser took it. */
  get taken(): TakenNotebook | null {
    return this.held?.taken ?? null;
  }

  /** What there is to choose at this level, in order. */
  get items(): CabinetItem[] {
    const { at, cabinet } = this;
    const { drawers } = cabinet.filing;
    const item = (target: CabinetTarget, count: number): CabinetItem => ({
      target,
      count,
      label: cabinet.labelOf(target),
      inView: this.sees(cabinet.anchorOf(target)),
    });
    if (at.level === 'room')
      return drawers.map(({ id, count }) => item({ kind: 'drawer', drawerId: id }, count));
    const { drawerId } = at;
    const folders = drawers.find(({ id }) => id === drawerId)?.folders ?? [];
    if (at.level === 'drawer')
      return folders.map(({ id, bookIds }) =>
        item({ kind: 'folder', drawerId, folderId: id }, bookIds.length),
      );
    const { folderId } = at;
    return (folders.find(({ id }) => id === folderId)?.bookIds ?? [])
      .filter((bookId) => cabinet.book(bookId))
      .map((bookId) => item({ kind: 'notebook', drawerId, folderId, bookId }, 1));
  }

  /** Fits the views to the element. */
  resize(): void {
    const width = Math.max(1, this.element.clientWidth);
    const height = Math.max(1, this.element.clientHeight);
    if (width === this.viewport.width && height === this.viewport.height) return;
    this.viewport = { width, height };
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.cabinet.fit(this.viewport);
    this.clamp();
    this.arrive();
  }

  home(immediate = false): void {
    this.go(ROOM, { immediate });
  }

  /** Goes to a drawer or folder. False if there is no such thing, and then nothing happens. */
  go(place: CabinetPlace, options: { immediate?: boolean } = {}): boolean {
    if (!this.exists(place)) return false;
    const { cabinet } = this;
    const immediate = options.immediate ?? false;
    const before = this.at;
    this.at = place;
    this.drift = 0;
    if (!samePlace(before, place)) this.focused = null;
    this.pointed = true;
    cabinet.hover(null);
    if (place.level === 'room') {
      cabinet.pull(null, options);
      // Before the drawer that one has come from.
      const slot = before.level === 'room' ? undefined : cabinet.slotOf(before.drawerId);
      if (slot) this.along = slot.x;
      else if (before.level === 'room') {
        const reach = this.reach();
        if (immediate) this.along = -reach;
      }
    } else {
      cabinet.pull(place.drawerId, options);
      const contents = cabinet.contents!;
      if (place.level === 'folder') {
        cabinet.open(place.folderId, options);
        this.along = 0;
      } else {
        const last = before.level === 'folder' && before.drawerId === place.drawerId;
        const folder = last ? contents.indexOf(before.folderId) : null;
        cabinet.open(null, options);
        cabinet.riffle(null);
        this.along = folder === null ? TRAY.length / 2 : contents.footOf(folder);
        if (contents.crowded) this.shift(0);
      }
    }
    this.clamp();
    if (immediate || cabinet.reducedMotion) this.arrive();
    if (!samePlace(before, place)) this.dispatchEvent({ type: 'placechange', place });
    return true;
  }

  /** One level up. False if there is none. */
  back(): boolean {
    const { at } = this;
    if (at.level === 'room') return false;
    return this.go(at.level === 'drawer' ? ROOM : { level: 'drawer', drawerId: at.drawerId });
  }

  /** Brings something at the current level into view and points at it, as the keyboard does. */
  point(target: CabinetTarget | null): void {
    const { cabinet, at } = this;
    this.focused = target;
    this.pointing = false;
    cabinet.hover(target);
    if (!target) return;
    this.drift = 0;
    if (target.kind === 'drawer' && at.level === 'room')
      this.along = cabinet.slotOf(target.drawerId)?.x ?? this.along;
    else if (target.kind === 'folder' && at.level === 'drawer') {
      const index = cabinet.contents?.indexOf(target.folderId) ?? null;
      if (index === null) return;
      cabinet.riffle(target.folderId);
      this.along = cabinet.contents!.footOf(index);
    } else if (target.kind === 'notebook' && at.level === 'folder' && cabinet.fan) {
      const { fan } = cabinet.fan;
      const k = this.items.findIndex(
        (item) => item.target.kind === 'notebook' && item.target.bookId === target.bookId,
      );
      const row = Math.floor(k / fan.columns) / Math.max(1, fan.rows - 1);
      this.along = row * this.reach();
    }
    this.clamp();
  }

  /** The same as a click on it. */
  choose(target: CabinetTarget): void {
    if (target.kind === 'drawer') this.go({ level: 'drawer', drawerId: target.drawerId });
    else if (target.kind === 'folder')
      this.go({ level: 'folder', drawerId: target.drawerId, folderId: target.folderId });
    else if (this.onSelect) this.onSelect(target.bookId, target.drawerId);
    else this.take(target.bookId, { drawerId: target.drawerId });
  }

  /** Goes to the folder that a note is in, by default in the drawer that is open if it is there. */
  show(bookId: string, options: { drawerId?: string; immediate?: boolean } = {}): void {
    const place = this.cabinet.placeOf(bookId, options.drawerId);
    if (!place) return;
    if (!samePlace(this.at, { level: 'folder', ...place }) || options.immediate)
      this.go({ level: 'folder', ...place }, options);
    this.point({ kind: 'notebook', ...place, bookId });
    this.cabinet.hover(null);
    if (options.immediate) this.arrive();
  }

  /**
   * Where a notebook is held up to the camera, in world space and a standing book's axes: its cover turned to the
   * reader, with a little of the coil's side showing.
   */
  presentation(size: BookSize): Pose {
    const camera = this.toWorld(standpoint(this.goal(), pose()));
    const spread = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(
      size.height / (0.7 * 2 * spread),
      size.width / (0.72 * 2 * spread * this.camera.aspect),
    );
    const quaternion = new Quaternion()
      .setFromAxisAngle(UP, 0.22)
      .premultiply(new Quaternion().setFromAxisAngle(ACROSS, -0.05))
      .multiply(FACING)
      .premultiply(camera.quaternion);
    const position = new Vector3(0, -size.height / 2, 0)
      .applyQuaternion(quaternion)
      .add(new Vector3(0, 0, -distance).applyQuaternion(camera.quaternion))
      .add(camera.position);
    return { position, quaternion };
  }

  /** Takes a notebook out and holds it up, from wherever the reader is. */
  take(bookId: string, options: { drawerId?: string; immediate?: boolean } = {}): TakenNotebook {
    const { cabinet } = this;
    this.show(bookId, options);
    const size = cabinet.sizeOf(bookId) ?? { width: 16, height: 21.2, thickness: 1.2 };
    const taken = cabinet.take(bookId, { to: this.presentation(size), ...options });
    this.held = { id: bookId, taken };
    return taken;
  }

  /** Returns the notebook in the hand to its folder. */
  async putBack(from?: Pose): Promise<void> {
    if (!this.held) return;
    const { id } = this.held;
    this.held = null;
    await this.cabinet.putBack(id, from ? { from } : {});
  }

  /** Moves the camera. Call once a frame, before `CabinetScene.update`. Returns true if it moved. */
  update(dt: number): boolean {
    const step = Math.min(dt, 0.1);
    this.follow();
    const { camera, view } = this;
    const before = new Matrix4().copy(camera.matrix);
    if (!this.pressed?.moved && this.drift) {
      this.shift(this.drift * step);
      this.drift *= Math.exp(-step / GLIDE);
      if (Math.abs(this.drift) < 0.5) this.drift = 0;
      this.clamp();
    }

    const goal = this.goal();
    view.x.goal = goal.target.x;
    view.y.goal = goal.target.y;
    view.z.goal = goal.target.z;
    view.pitch.goal = goal.pitch;
    view.extent.goal = Math.log(goal.extent);
    const rate = this.pressed?.moved ? DRAGGED : RATE;
    for (const spring of Object.values(view)) {
      spring.step(step, rate);
      if (Math.abs(spring.value - spring.goal) < 1e-4 && Math.abs(spring.velocity) < 1e-3)
        spring.snap();
    }
    const calm = this.cabinet.reducedMotion || this.held !== null || !this.pointing;
    this.sway.x.goal = calm ? 0 : this.pointer.x;
    this.sway.y.goal = calm ? 0 : this.pointer.y;
    for (const sway of [this.sway.x, this.sway.y]) {
      sway.step(step, 2.2);
      // It would creep on for many seconds, and every picture would be drawn for nothing.
      if (Math.abs(sway.value - sway.goal) < 0.001 && Math.abs(sway.velocity) < 0.005) sway.snap();
    }
    this.stand();
    if (this.pointed && !this.pressed && !this.held && this.enabled) {
      this.pointed = false;
      this.trace();
    }
    return !before.equals(camera.matrix);
  }

  dispose(): void {
    this.abort.abort();
  }

  /** Goes along when the filing has been changed: to what is left of the place that one was at. */
  private follow(): void {
    const { filing } = this.cabinet;
    if (filing === this.filing) return;
    this.filing = filing;
    this.focused = null;
    this.pointed = true;
    const { at } = this;
    if (!this.exists(at)) {
      const drawer: CabinetPlace =
        at.level === 'folder' ? { level: 'drawer', drawerId: at.drawerId } : ROOM;
      this.go(this.exists(drawer) ? drawer : ROOM);
    }
    this.clamp();
  }

  private exists(place: CabinetPlace): boolean {
    if (place.level === 'room') return true;
    const drawer = this.cabinet.filing.drawers.find(({ id }) => id === place.drawerId);
    if (place.level === 'drawer') return drawer !== undefined;
    return drawer?.folders.some(({ id }) => id === place.folderId) ?? false;
  }

  /** The view that the camera is on its way to. */
  private goal(): View {
    const { at, cabinet, viewport, along } = this;
    if (at.level !== 'room') {
      if (at.level === 'folder' && cabinet.fan)
        return fanView(cabinet.fan.frame, cabinet.fan.fan, viewport, along);
      const slot = cabinet.slotOf(at.drawerId);
      if (slot) return drawerView(slot, viewport, along);
    }
    return roomView(cabinet.plan, viewport, along);
  }

  /** How far `along` goes. */
  private reach(): number {
    const { at, cabinet, viewport } = this;
    if (at.level === 'drawer') return TRAY.length;
    if (at.level === 'folder') return cabinet.fan ? fanOverflow(cabinet.fan.fan, viewport) : 0;
    return roomReach(cabinet.plan, viewport, roomView(cabinet.plan, viewport).extent);
  }

  private clamp(): void {
    const reach = this.reach();
    this.along = MathUtils.clamp(this.along, this.at.level === 'room' ? -reach : 0, reach);
  }

  /** Is where it was going. */
  private arrive(): void {
    const { target, pitch, extent } = this.goal();
    const { view } = this;
    view.x.snap(target.x);
    view.y.snap(target.y);
    view.z.snap(target.z);
    view.pitch.snap(pitch);
    view.extent.snap(Math.log(extent));
    this.stand();
  }

  private stand(): void {
    const { camera, view, sway } = this;
    const target = new Vector3(view.x.value, view.y.value, view.z.value);
    const extent = Math.exp(view.extent.value);
    const at = standpoint({ target, pitch: view.pitch.value, extent }, pose());
    // The head moves with the pointer, and goes on looking at the same place.
    const distance = distanceOf(extent);
    at.position.x += sway.x.value * distance * 0.026;
    at.position.y += sway.y.value * distance * 0.014;
    at.quaternion.setFromRotationMatrix(new Matrix4().lookAt(at.position, target, UP));
    const { position, quaternion } = this.toWorld(at);
    camera.position.copy(position);
    camera.quaternion.copy(quaternion);
    camera.near = 4;
    camera.far = 6000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  private toWorld(local: Pose): Pose {
    const { object } = this.cabinet;
    object.updateWorldMatrix(true, false);
    return {
      position: object.localToWorld(local.position.clone()),
      quaternion: object.getWorldQuaternion(new Quaternion()).multiply(local.quaternion),
    };
  }

  private sees(point: Vector3): boolean {
    const { x, y, z } = point.project(this.camera);
    return z < 1 && Math.abs(x) < 1 && Math.abs(y) < 1;
  }

  /** What is under the pointer. */
  private aim(): CabinetTarget | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.cabinet.pick(this.raycaster);
  }

  private trace(): void {
    if (!this.pointing) {
      if (!this.focused) this.cabinet.hover(null);
      return;
    }
    const target = this.offered(this.aim());
    this.focused = null;
    this.cabinet.hover(target);
    this.element.style.cursor = target ? 'pointer' : '';
  }

  /** Leaves out what a click would not choose. */
  private offered(target: CabinetTarget | null): CabinetTarget | null {
    const { at } = this;
    if (!target || at.level === 'room') return target;
    if (target.kind === 'drawer' && target.drawerId === at.drawerId) return null;
    if (at.level === 'folder' && target.kind === 'folder' && target.folderId === at.folderId)
      return null;
    return target;
  }

  private click(): void {
    const target = this.aim();
    if (this.held) {
      if (target?.kind !== 'notebook' || target.bookId !== this.held.id) this.dismiss();
      return;
    }
    const choice = this.offered(target);
    // Beside a folder another drawer is as likely to be hit by accident as on purpose.
    if (choice && !(this.at.level === 'folder' && choice.kind === 'drawer')) this.choose(choice);
    else this.back();
  }

  private dismiss(): void {
    this.dispatchEvent({ type: 'dismiss' });
    if (!this.onSelect) void this.putBack();
  }

  /** Along the wall, through the folders of a drawer or down a fan. */
  private shift(by: number): void {
    this.along += by;
    this.clamp();
    const { at, cabinet } = this;
    if (at.level !== 'drawer') return;
    const { contents } = cabinet;
    const folders = cabinet.filing.drawers.find(({ id }) => id === at.drawerId)?.folders;
    const folder = contents && folders?.[contents.nearest(this.along)];
    if (folder) cabinet.riffle(folder.id);
  }

  /** To the next drawer from a drawer, or from folder to folder. */
  private sidestep(by: number): void {
    const { at, cabinet } = this;
    if (at.level === 'room') return;
    const { drawers } = cabinet.filing;
    const index = drawers.findIndex(({ id }) => id === at.drawerId);
    if (at.level === 'drawer') {
      const next = drawers[index + by];
      if (next) this.go({ level: 'drawer', drawerId: next.id });
      return;
    }
    const { folders } = drawers[index]!;
    const next = folders[folders.findIndex(({ id }) => id === at.folderId) + by];
    if (next) this.go({ level: 'folder', drawerId: at.drawerId, folderId: next.id });
  }

  /** Nearer (above 0) or further, by the logarithm of a scale. One gesture is one step, however far it goes. */
  private zoom(by: number): void {
    if (this.stepped) return;
    this.turned += by;
    if (Math.abs(this.turned) < PINCH) return;
    const nearer = this.turned > 0;
    this.stepped = true;
    if (!nearer) return void this.back();
    const target = this.offered(this.aim());
    if (target && target.kind !== 'notebook') this.choose(target);
  }

  private track(event: { clientX: number; clientY: number }): Vector2 {
    const box = this.element.getBoundingClientRect();
    const at = new Vector2(event.clientX - box.left, event.clientY - box.top);
    this.pointer.set((at.x / this.viewport.width) * 2 - 1, 1 - (at.y / this.viewport.height) * 2);
    this.pointed = true;
    return at;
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
      const at = this.track(event);
      this.pointers.set(event.pointerId, at);
      this.drift = 0;
      if (this.pointers.size === 1) {
        this.pressed = { at, moved: false, last: event.timeStamp };
      } else if (this.pressed) {
        this.pressed.moved = true;
        this.spread = this.fingers();
        this.turned = 0;
        this.stepped = false;
      }
    });
    on('pointermove', (event) => {
      this.pointing = event.pointerType === 'mouse';
      const at = this.track(event);
      const last = this.pointers.get(event.pointerId);
      if (!last || !this.pressed) return;
      this.pointers.set(event.pointerId, at);
      if (this.pointers.size > 1) {
        const apart = this.fingers();
        if (!this.held) this.zoom(Math.log(apart / this.spread));
        this.spread = apart;
        return;
      }
      if (!this.pressed.moved) {
        if (at.distanceTo(this.pressed.at) < DRAG) return;
        this.pressed.moved = true;
        this.pressed.last = event.timeStamp;
        if (this.held) return;
        this.cabinet.hover(null);
        element.setPointerCapture(event.pointerId);
        element.style.cursor = 'grabbing';
        return;
      }
      if (this.held) return;
      const scale = Math.exp(this.view.extent.value) / this.viewport.height;
      // The wall goes with the hand sideways; folders and a long fan do so up and down.
      const by =
        this.at.level === 'room'
          ? (last.x - at.x) * scale
          : this.at.level === 'drawer'
            ? (at.y - last.y) * scale * 1.3
            : (last.y - at.y) * scale;
      this.shift(by);
      const seconds = Math.max(0.004, (event.timeStamp - this.pressed.last) / 1000);
      this.pressed.last = event.timeStamp;
      this.drift += (by / seconds - this.drift) * Math.min(1, seconds / 0.05);
    });
    const release = (event: PointerEvent, canceled: boolean) => {
      const at = this.pointers.get(event.pointerId);
      if (!this.pointers.delete(event.pointerId) || this.pointers.size || !this.pressed) return;
      const { moved, last, at: from } = this.pressed;
      this.pressed = null;
      this.pointed = true;
      if (canceled) return;
      if (!moved) return this.click();
      // Held still before letting go: no flick.
      if (event.timeStamp - last > 80) this.drift = 0;
      const [dx, dy] = [at!.x - from.x, at!.y - from.y];
      if (!this.held && !this.spread && Math.abs(dx) > SWIPE && Math.abs(dx) > 1.6 * Math.abs(dy))
        this.sidestep(dx < 0 ? 1 : -1);
      this.spread = 0;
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
        this.track(event);
        const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 400 : 1;
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          if (event.timeStamp - this.zoomed > REST) {
            this.turned = 0;
            this.stepped = false;
          }
          this.zoomed = event.timeStamp;
          this.zoom(-event.deltaY * unit * (event.ctrlKey ? 0.008 : 0.002));
          return;
        }
        const { level } = this.at;
        const scale = (Math.exp(this.view.extent.goal) / this.viewport.height) * unit;
        const before = this.along;
        if (level === 'room')
          this.shift((event.deltaX + (event.shiftKey ? event.deltaY : 0)) * scale);
        else this.shift(event.deltaY * scale * (level === 'drawer' ? -0.6 : 1));
        // At the end the page around may scroll on.
        if (this.along !== before) event.preventDefault();
      },
      { passive: false },
    );
    on('keydown', (event) => this.key(event));
  }

  private key(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (key === 'Escape') {
      if (this.held) this.dismiss();
      else if (!this.back()) return;
      event.preventDefault();
      return;
    }
    if (this.held) return;
    if (key === 'Enter' || key === ' ') {
      if (!this.focused) return;
      event.preventDefault();
      this.choose(this.focused);
      return;
    }
    const arrows: Record<string, [x: number, y: number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    const { items } = this;
    const from = items.findIndex(({ target }) => this.focused && sameTarget(target, this.focused));
    let to: number | undefined;
    if (key === 'Home') to = 0;
    else if (key === 'End') to = items.length - 1;
    else if (arrows[key]) to = from < 0 ? this.first(items) : this.neighbour(from, ...arrows[key]);
    if (to === undefined) return;
    event.preventDefault();
    if (items[to]) this.point(items[to]!.target);
  }

  private first(items: CabinetItem[]): number {
    return Math.max(
      0,
      items.findIndex(({ inView }) => inView),
    );
  }

  /** What is to the right or above, by its number among the items. */
  private neighbour(from: number, x: number, y: number): number {
    const { at, cabinet } = this;
    const { rows } = cabinet.plan;
    // Drawers are numbered down each cabinet, folders from front to back.
    if (at.level === 'room') {
      const row = from % rows;
      return y && (row - y < 0 || row - y >= rows) ? -1 : from + x * rows - y;
    }
    if (at.level === 'drawer') return from + x + y;
    return from + x - y * (cabinet.fan?.fan.columns ?? 1);
  }

  private fingers(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.max(1, a.distanceTo(b)) : 1;
  }
}

const samePlace = (a: CabinetPlace, b: CabinetPlace): boolean =>
  a.level === b.level &&
  (a.level === 'room' ||
    (a.drawerId === (b as typeof a).drawerId &&
      (a.level === 'drawer' || a.folderId === (b as typeof a).folderId)));
