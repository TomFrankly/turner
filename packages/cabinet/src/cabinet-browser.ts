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
import type { BookSize, ShelfBook } from '@turner/core';
import { type CabinetScene, sameTarget } from './cabinet-scene.ts';
import { CARD } from './joinery.ts';
import { CABINET, TRAY, type Viewport } from './layout.ts';
import { BLANK_NOTE } from './notes.ts';
import type {
  Box,
  CabinetBrowserEventMap,
  CabinetItem,
  CabinetPlace,
  CabinetTarget,
  TakenNotebook,
} from './types.ts';
import {
  distanceOf,
  drawerView,
  FIELD_OF_VIEW,
  roomReach,
  heldBefore,
  labelView,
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
/** How long a finger rests on a drawer until its menu comes, ms: a little before a browser would act on it. */
const LONG_PRESS = 450;
/** After the menu has been asked for in another way a browser may still ask for its own, ms. */
const ECHO = 1000;
/** How far fingers spread or close, or a wheel turns with the control key, for a level up or down. */
const PINCH = Math.log(1.28);
/** Pause after which a wheel begins a new gesture, ms. Longer than between the events of a trackpad running out. */
const REST = 220;
/** The same after which notebooks that are flicked through come to rest, ms. */
const PAUSE = 140;
/** Pixels to the next notebook, for the wheel and for a drag. */
const WHEEL_STEP = 55;
const DRAG_STEP = 50;
/** Time for a flick to lose 63% of its speed, s. */
const GLIDE = 0.35;
/** Frequencies of the springs that move the camera, 1/s: in general, and while something is dragged. */
const RATE = 4.7;
const DRAGGED = 26;
/** How much more is seen while a folder is taken out or put away, and how much higher the reader looks, cm. */
const BACK = { extent: 20, up: 9 };

const UP = new Vector3(0, 1, 0);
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
  /**
   * Along the wall in the room, along the drawer from its face, or down the list of a folder, cm; or number of the
   * notebook that is flicked to.
   */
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
  private pressed: { at: Vector2; moved: boolean; last: number; isTouch?: boolean } | null = null;
  private spread = 0;
  /** How far the present pinch or turn of the wheel has got, whether it has led anywhere, and when it was last felt. */
  private turned = 0;
  private stepped = false;
  private zoomed = 0;
  private readonly pointer = new Vector2();
  private pointing = false;
  /** When the wheel was last turned, ms. */
  private wheeled = 0;
  private pointed = false;
  /** What the keyboard has got to. */
  private focused: CabinetTarget | null = null;
  private readonly raycaster = new Raycaster();
  private held: { id: string; taken: TakenNotebook } | null = null;
  private filing: unknown;
  /** Where in the text of a card a drag over it began. */
  private anchor: number | null = null;
  /** Of a finger that may be resting on a drawer. */
  private resting: ReturnType<typeof setTimeout> | undefined;
  /** When a menu was last asked for by a finger or the keyboard, ms. */
  private asked = -Infinity;

  constructor(options: CabinetBrowserOptions) {
    super();
    this.cabinet = options.cabinet;
    this.camera = options.camera;
    this.element = options.element;
    this.onSelect = options.onSelect;
    this.filing = this.cabinet.filing;
    this.camera.fov = FIELD_OF_VIEW;
    if (!this.element.hasAttribute('tabindex')) this.element.tabIndex = 0;
    const { style } = this.element;
    style.touchAction = 'none';
    // A long press is not to select anything, or to bring up what a browser offers for pictures.
    style.userSelect = 'none';
    style.setProperty('-webkit-user-select', 'none');
    style.setProperty('-webkit-touch-callout', 'none');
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
      inView: at.level === 'folder' ? cabinet.shows(target) : this.sees(cabinet.anchorOf(target)),
    });
    const { canMakeNotes, canMakeDrawers } = cabinet;
    if (at.level === 'room') {
      const its = drawers.map(({ id, count }) => item({ kind: 'drawer', drawerId: id }, count));
      return canMakeDrawers ? [...its, item({ kind: 'label', drawerId: null, slot: 0 }, 0)] : its;
    }
    const { drawerId } = at;
    if (at.level === 'label' || drawerId === null) return [];
    const folders = drawers.find(({ id }) => id === drawerId)?.folders ?? [];
    if (at.level === 'drawer') {
      const its = folders
        .filter(({ bookIds }) => bookIds.length)
        .map(({ id, bookIds }) => item({ kind: 'folder', drawerId, folderId: id }, bookIds.length));
      if (canMakeNotes) its.push(item({ kind: 'blank', drawerId }, 0));
      if (cabinet.canName(drawerId)) its.push(item({ kind: 'label', drawerId }, 0));
      return its;
    }
    const { folderId } = at;
    const its = (folders.find(({ id }) => id === folderId)?.bookIds ?? [])
      .filter((bookId) => cabinet.book(bookId))
      .map((bookId) => item({ kind: 'notebook', drawerId, folderId, bookId }, 1));
    if (canMakeNotes) its.push(item({ kind: 'blank', drawerId, folderId }, 0));
    return its;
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
    if (place.level === 'label') {
      cabinet.christen(place.slot ?? 0);
      if (place.drawerId !== null) cabinet.open(null, options);
      cabinet.pull(place.drawerId, options);
    } else if (place.level === 'room') {
      cabinet.pull(null, options);
      // Before the drawer that one has come from.
      const slot =
        before.level === 'room' || before.drawerId === null
          ? undefined
          : cabinet.slotOf(before.drawerId);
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
    if (at.level === 'drawer' || at.drawerId === null) return this.go(ROOM);
    return this.go({ level: 'drawer', drawerId: at.drawerId });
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
    } else if (at.level === 'folder') this.along = cabinet.leafTo(target, this.along);
    this.clamp();
  }

  /** The same as a click on it. */
  choose(target: CabinetTarget): void {
    if (target.kind === 'drawer') this.go({ level: 'drawer', drawerId: target.drawerId });
    else if (target.kind === 'folder')
      this.go({ level: 'folder', drawerId: target.drawerId, folderId: target.folderId });
    else if (target.kind === 'blank') this.newNote(target);
    else if (target.kind === 'label') this.write(target.drawerId, target.slot);
    else if (this.onSelect) this.onSelect(target.bookId, target.drawerId);
    else this.take(target.bookId, { drawerId: target.drawerId });
  }

  /**
   * Takes the blank notebook, by default that of the folder or drawer where the reader is, and says so with `newnote`.
   * False if there is none.
   */
  newNote(from: { drawerId?: string; folderId?: string } = {}): boolean {
    const { at, cabinet } = this;
    const drawerId = from.drawerId ?? (at.level === 'room' ? null : at.drawerId);
    if (!cabinet.canMakeNotes || this.held || drawerId === null) return false;
    const folderId = from.folderId ?? (at.level === 'folder' ? at.folderId : undefined);
    if (!this.exists({ level: 'drawer', drawerId })) return false;
    const taken = this.take(BLANK_NOTE, { drawerId, direct: at.level === 'drawer' });
    this.dispatchEvent({ type: 'newnote', drawerId, ...(folderId && { folderId }), taken });
    return true;
  }

  /**
   * The notebook in the hand is this note from now on, and goes back to where that is filed: a blank one that has been
   * written in, or a note that its source has given another id. The filing may tell of the note before or after.
   */
  adopt(book: ShelfBook): void {
    if (!this.held) return;
    this.cabinet.adopt(this.held.id, book);
    this.held.id = book.id;
  }

  /** Goes close to the card of a drawer, or of one nobody uses yet, and says so with `label`. */
  write(drawerId: string | null, slot = 0): boolean {
    const { cabinet } = this;
    if (drawerId === null ? !cabinet.canMakeDrawers : !cabinet.canName(drawerId)) return false;
    if (!this.go({ level: 'label', drawerId, ...(drawerId === null && { slot }) })) return false;
    this.dispatchEvent({ type: 'label', drawerId });
    return true;
  }

  /**
   * The place between the letters of the label draft that is nearest to a point in the window, in CSS pixels; null
   * beside the card.
   */
  labelPointToOffset(clientX: number, clientY: number): number | null {
    this.track({ clientX, clientY });
    return this.offsetUnder();
  }

  /** The drawer at a point in the window, in CSS pixels, if it may have a menu. */
  drawerUnder(clientX: number, clientY: number): string | null {
    const box = this.element.getBoundingClientRect();
    const at = new Vector2(
      ((clientX - box.left) / this.viewport.width) * 2 - 1,
      1 - ((clientY - box.top) / this.viewport.height) * 2,
    );
    this.raycaster.setFromCamera(at, this.camera);
    const target = this.cabinet.pick(this.raycaster);
    if (target?.kind !== 'drawer' && target?.kind !== 'label') return null;
    const { drawerId } = target;
    return drawerId !== null && this.cabinet.hasMenu(drawerId) ? drawerId : null;
  }

  /**
   * Asks for the menu of a drawer as the keyboard does: by default of the one that has the focus, or else is open.
   * False if there is none.
   */
  openMenu(drawerId?: string): boolean {
    const { focused, at, cabinet } = this;
    const its = focused?.kind === 'drawer' || focused?.kind === 'label' ? focused.drawerId : null;
    const id = drawerId ?? its ?? (at.level === 'room' ? null : at.drawerId);
    if (id === null || !this.isFree || !cabinet.hasMenu(id)) return false;
    const card = this.cardOnScreen(id)?.card;
    if (!card) return false;
    // The card of an open drawer can be below the picture.
    const box = this.element.getBoundingClientRect();
    const x = MathUtils.clamp(card.left + 0.2 * card.width, box.left, box.right);
    const y = MathUtils.clamp(card.top + 0.8 * card.height, box.top, box.bottom);
    this.askMenu(id, x, y, 'keys');
    return true;
  }

  /**
   * Where the card of a drawer is in the window, and its icon or the place for one, in the present picture. Null stands
   * for the drawer that is being given its first name.
   */
  cardOnScreen(drawerId: string | null): { card: Box; icon: Box } | null {
    const { at, cabinet } = this;
    const slot = at.level === 'label' ? at.slot : undefined;
    const middle = cabinet.cardOf({ drawerId, ...(slot !== undefined && { slot }) });
    if (!middle) return null;
    const { width, height } = CARD;
    const icon = cabinet.iconOf(drawerId);
    return {
      card: this.boxOf(middle, {
        left: -width / 2,
        right: width / 2,
        top: height / 2,
        bottom: -height / 2,
      }),
      icon: this.boxOf(middle, icon),
    };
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
    const eye = standpoint(this.end(), pose());
    return this.toWorld(heldBefore(eye, size, this.camera.aspect));
  }

  /**
   * Takes a notebook out and holds it up, from wherever the reader is.
   *
   * @param direct straight out of the drawer that is open, without opening its folder
   */
  take(
    bookId: string,
    options: { drawerId?: string; immediate?: boolean; direct?: boolean } = {},
  ): TakenNotebook {
    const { cabinet } = this;
    if (this.held && this.held.id !== bookId) void this.putBack();
    const direct = options.direct && this.at.level === 'drawer';
    if (!direct) this.show(bookId, options);
    const size = cabinet.sizeOf(bookId) ?? { width: 16, height: 21.2, thickness: 1.2 };
    const taken = cabinet.take(bookId, { to: this.presentation(size), ...options });
    this.held = { id: bookId, taken };
    return taken;
  }

  /**
   * Returns the notebook in the hand to its folder.
   *
   * @param from see `CabinetScene.putBack`, also for `landed`
   */
  async putBack(from?: Pose, options: { landed?: boolean } = {}): Promise<void> {
    if (!this.held) return;
    const { id } = this.held;
    this.held = null;
    await this.cabinet.putBack(id, { ...options, ...(from && { from }) });
  }

  /** Moves the camera. Call once a frame, before `CabinetScene.update`. Returns true if it moved. */
  update(dt: number): boolean {
    const step = Math.min(dt, 0.1);
    this.follow();
    const { camera, view } = this;
    const before = new Matrix4().copy(camera.matrix);
    if (this.flicks && !this.pressed && !this.drift && performance.now() - this.wheeled > PAUSE)
      this.settle();
    if (!this.pressed?.moved && this.drift) {
      this.shift(this.drift * step);
      this.drift *= Math.exp(-step / GLIDE);
      if (Math.abs(this.drift) < 0.5) this.drift = 0;
      this.clamp();
    }

    if (this.at.level === 'folder') this.cabinet.leaf(this.along);
    const goal = this.end();
    const { passing } = this.cabinet;
    goal.extent += BACK.extent * passing;
    goal.target.y += BACK.up * passing;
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
    clearTimeout(this.resting);
    this.abort.abort();
  }

  /** Goes along when the filing has been changed: to what is left of the place that one was at. */
  private follow(): void {
    const { filing } = this.cabinet;
    if (filing === this.filing) return;
    this.filing = filing;
    this.focused = null;
    this.pointed = true;
    const { at, cabinet } = this;
    let now = at;
    if (at.level !== 'room' && at.drawerId !== null) {
      const drawerId = cabinet.heirOf(at.drawerId);
      // What is in the hand may have taken its folder along.
      if (at.level === 'folder')
        now = { ...at, drawerId, folderId: cabinet.openFolder ?? at.folderId };
      else now = { ...at, drawerId };
    }
    if (!this.exists(now)) {
      const drawer: CabinetPlace =
        now.level === 'folder' ? { level: 'drawer', drawerId: now.drawerId } : ROOM;
      this.go(this.exists(drawer) ? drawer : ROOM);
    } else if (!samePlace(at, now)) {
      this.at = now;
      this.dispatchEvent({ type: 'placechange', place: now });
    }
    this.clamp();
  }

  private exists(place: CabinetPlace): boolean {
    if (place.level === 'room') return true;
    if (place.level === 'label' && place.drawerId === null)
      return this.cabinet.plan.blanks[place.slot ?? 0] !== undefined;
    const drawer = this.cabinet.filing.drawers.find(({ id }) => id === place.drawerId);
    if (place.level !== 'folder') return drawer !== undefined;
    return drawer?.folders.some(({ id }) => id === place.folderId) ?? false;
  }

  /** The view that the camera is to have. */
  private end(): View {
    const { at, cabinet, viewport, along } = this;
    if (at.level === 'label') {
      const card = cabinet.cardOf(at);
      if (card) return labelView(card, viewport);
    } else if (at.level !== 'room') {
      const look = at.level === 'folder' ? cabinet.folderLook(viewport) : null;
      if (look) return look;
      const slot = cabinet.slotOf(at.drawerId);
      if (slot) return drawerView(slot, viewport, along);
    }
    return roomView(cabinet.plan, viewport, along);
  }

  /** How far `along` goes. */
  private reach(): number {
    const { at, cabinet, viewport } = this;
    if (at.level === 'drawer') return TRAY.length;
    if (at.level === 'folder') return cabinet.folderReach;
    if (at.level === 'label') return 0;
    return roomReach(cabinet.plan, viewport, roomView(cabinet.plan, viewport).extent);
  }

  private clamp(): void {
    const reach = this.reach();
    this.along = MathUtils.clamp(this.along, this.at.level === 'room' ? -reach : 0, reach);
  }

  /** Is where it was going. */
  private arrive(): void {
    const { target, pitch, extent } = this.end();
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

  private offsetUnder(beyond = false): number | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.cabinet.offsetUnder(this.raycaster, beyond);
  }

  private onIcon(): boolean {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.cabinet.onIcon(this.raycaster);
  }

  /** @param sides from the middle of a card, cm */
  private boxOf(
    middle: Vector3,
    sides: { left: number; right: number; top: number; bottom: number },
  ): Box {
    const { left: x, top: y } = this.element.getBoundingClientRect();
    const { width, height } = this.viewport;
    const corners = [sides.left, sides.right].flatMap((across) =>
      [sides.top, sides.bottom].map((up) => {
        const at = this.cabinet.object.localToWorld(
          new Vector3(middle.x + across, middle.y + up, middle.z),
        );
        at.project(this.camera);
        return [x + ((at.x + 1) / 2) * width, y + ((1 - at.y) / 2) * height] as const;
      }),
    );
    const [xs, ys] = [corners.map(([at]) => at), corners.map(([, at]) => at)];
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  }

  /** Whether the reader neither holds nor writes anything. */
  private get isFree(): boolean {
    return !this.held && this.at.level !== 'label';
  }

  private askMenu(drawerId: string, x: number, y: number, by: 'mouse' | 'touch' | 'keys'): void {
    this.drift = 0;
    // What is still pressed neither chooses nor moves anything any more.
    this.pressed = null;
    if (by !== 'mouse') this.asked = performance.now();
    this.dispatchEvent({ type: 'menu', drawerId, x, y, by });
  }

  private trace(): void {
    if (!this.pointing) {
      if (!this.focused) this.cabinet.hover(null);
      return;
    }
    if (this.at.level === 'label') {
      const beside = this.offsetUnder() === null ? '' : 'text';
      this.element.style.cursor = this.onIcon() ? 'pointer' : beside;
      return;
    }
    const target = this.offered(this.aim());
    this.focused = null;
    this.cabinet.hover(target, this.cabinet.onList(this.raycaster));
    this.element.style.cursor = target ? 'pointer' : '';
  }

  /** Leaves out what a click would not choose. */
  private offered(target: CabinetTarget | null): CabinetTarget | null {
    const { at } = this;
    if (!target || at.level === 'room') return target;
    if (target.kind === 'drawer' && target.drawerId === at.drawerId) return null;
    // Blank drawers are for those who look at the cabinets.
    if (target.kind === 'label' && target.drawerId === null) return null;
    if (at.level === 'folder' && target.kind === 'folder' && target.folderId === at.folderId)
      return null;
    return target;
  }

  private click(): void {
    if (this.at.level === 'label') {
      if (this.onIcon()) this.dispatchEvent({ type: 'icon', drawerId: this.at.drawerId });
      else if (this.offsetUnder() === null) this.dispatchEvent({ type: 'dismiss' });
      return;
    }
    const target = this.aim();
    if (this.held) {
      const its =
        target?.kind === 'blank' ? BLANK_NOTE : target?.kind === 'notebook' && target.bookId;
      if (its !== this.held.id) this.dismiss();
      return;
    }
    // Paper and card of an open folder are neither to be chosen nor beside it.
    if (this.at.level === 'folder' && target?.kind === 'folder' && !this.offered(target)) return;
    const choice = this.offered(target);
    if (choice && this.flicks && (choice.kind === 'notebook' || choice.kind === 'blank')) {
      const to = this.cabinet.leafTo(choice, this.along);
      if (to !== Math.round(this.along)) return void this.settle(to);
    }
    // Beside a folder another drawer is as likely to be hit by accident as on purpose.
    if (choice && !(this.at.level === 'folder' && choice.kind === 'drawer')) this.choose(choice);
    else this.back();
  }

  private dismiss(): void {
    this.dispatchEvent({ type: 'dismiss' });
    if (!this.onSelect) void this.putBack();
  }

  /** Whether notebooks are flicked through, one by one. */
  private get flicks(): boolean {
    return this.at.level === 'folder' && this.cabinet.folderView === 'flick';
  }

  /** Comes to rest with one of the notebooks in front. */
  private settle(at = this.along): void {
    this.along = Math.round(at);
    this.drift = 0;
    this.clamp();
  }

  /** Along the wall, through the folders of a drawer, or through what is in one. */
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
    if (at.level === 'room' || at.level === 'label') return;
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
    if (target?.kind === 'drawer' || target?.kind === 'folder') this.choose(target);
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

    // Whatever drives the letters on a card keeps the focus, and phones their keyboard.
    on('mousedown', (event) => {
      if (this.at.level === 'label') event.preventDefault();
    });
    on('pointerdown', (event) => {
      if (event.button !== 0) return;
      const at = this.track(event);
      this.pointers.set(event.pointerId, at);
      this.drift = 0;
      if (this.pointers.size === 1) {
        this.pressed = { at, moved: false, last: event.timeStamp };
        this.anchor = this.at.level === 'label' && !this.onIcon() ? this.offsetUnder() : null;
        if (event.pointerType !== 'mouse') this.rest(event);
        if (this.anchor !== null)
          this.dispatchEvent({ type: 'caret', anchor: this.anchor, offset: this.anchor });
      } else if (this.pressed) {
        clearTimeout(this.resting);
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
      if (this.anchor !== null) {
        this.pressed.moved ||= at.distanceTo(this.pressed.at) >= DRAG;
        const offset = this.offsetUnder(true)!;
        this.dispatchEvent({ type: 'caret', anchor: this.anchor, offset });
        return;
      }
      if (this.pointers.size > 1) {
        const apart = this.fingers();
        if (!this.held) this.zoom(Math.log(apart / this.spread));
        this.spread = apart;
        return;
      }
      if (!this.pressed.moved) {
        if (at.distanceTo(this.pressed.at) < DRAG) return;
        this.pressed.moved = true;
        clearTimeout(this.resting);
        this.pressed.last = event.timeStamp;
        if (this.held) return;
        this.cabinet.hover(null);
        element.setPointerCapture(event.pointerId);
        element.style.cursor = 'grabbing';
        return;
      }
      if (this.held) return;
      const scale = Math.exp(this.view.extent.value) / this.viewport.height;
      // The wall goes with the hand sideways; folders and a list do so up and down.
      const by =
        this.at.level === 'room'
          ? (last.x - at.x) * scale
          : this.at.level === 'drawer'
            ? (at.y - last.y) * scale * 1.3
            : this.flicks
              ? (at.y - last.y) / DRAG_STEP
              : (last.y - at.y) * scale;
      this.shift(by);
      const seconds = Math.max(0.004, (event.timeStamp - this.pressed.last) / 1000);
      this.pressed.last = event.timeStamp;
      this.drift += (by / seconds - this.drift) * Math.min(1, seconds / 0.05);
    });
    const release = (event: PointerEvent, canceled: boolean) => {
      clearTimeout(this.resting);
      const at = this.pointers.get(event.pointerId);
      if (!this.pointers.delete(event.pointerId) || this.pointers.size || !this.pressed) return;
      const { moved, last, at: from } = this.pressed;
      this.pressed = null;
      this.pointed = true;
      if (canceled || this.anchor !== null) return void (this.anchor = null);
      if (!moved) return this.click();
      // Held still before letting go: no flick.
      if (event.timeStamp - last > 80) this.drift = 0;
      const [dx, dy] = [at!.x - from.x, at!.y - from.y];
      if (!this.held && !this.spread && Math.abs(dx) > SWIPE && Math.abs(dx) > 1.6 * Math.abs(dy))
        this.sidestep(dx < 0 ? 1 : -1);
      this.spread = 0;
      // As far as the flick would carry it.
      if (this.flicks) this.settle(this.along + this.drift * 0.12);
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
        this.wheeled = event.timeStamp;
        const scale = (Math.exp(this.view.extent.goal) / this.viewport.height) * unit;
        const before = this.along;
        if (level === 'room')
          this.shift((event.deltaX + (event.shiftKey ? event.deltaY : 0)) * scale);
        else if (this.flicks) this.shift((event.deltaY * unit) / WHEEL_STEP);
        else this.shift(event.deltaY * scale * (level === 'drawer' ? -0.6 : 1));
        // At the end the page around may scroll on.
        if (this.along !== before) event.preventDefault();
      },
      { passive: false },
    );
    on('contextmenu', (event) => {
      // Of a press that has been answered already.
      const isEcho = performance.now() - this.asked < ECHO;
      const drawerId = this.isFree ? this.drawerUnder(event.clientX, event.clientY) : null;
      if (!isEcho && drawerId === null) return;
      event.preventDefault();
      // A finger that has not rested for long enough yet still may.
      if (isEcho || drawerId === null || this.pressed?.isTouch) return;
      this.pointers.clear();
      this.askMenu(drawerId, event.clientX, event.clientY, 'mouse');
    });
    on('keydown', (event) => this.key(event));
  }

  /** Has the menu of a drawer come if the finger stays on it. */
  private rest({ clientX, clientY }: PointerEvent): void {
    this.pressed!.isTouch = true;
    clearTimeout(this.resting);
    const drawerId = this.isFree ? this.drawerUnder(clientX, clientY) : null;
    if (drawerId === null) return;
    this.resting = setTimeout(() => {
      if (this.enabled && this.isFree && this.pressed)
        this.askMenu(drawerId, clientX, clientY, 'touch');
    }, LONG_PRESS);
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
    if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) {
      if (this.openMenu()) event.preventDefault();
      return;
    }
    if (key.toLowerCase() === 'n') {
      if (this.newNote()) event.preventDefault();
      return;
    }
    if (key === 'Enter' || key === ' ') {
      const choice = this.focused ?? (this.flicks && this.items[Math.round(this.along)]?.target);
      if (!choice) return;
      event.preventDefault();
      this.choose(choice);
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
    if (this.flicks) return MathUtils.clamp(Math.round(this.along) + 1, 0, items.length - 1);
    return Math.max(
      0,
      items.findIndex(({ inView }) => inView),
    );
  }

  /** What is to the right or above, by its number among the items. */
  private neighbour(from: number, x: number, y: number): number {
    const { at, cabinet } = this;
    if (at.level === 'room') {
      const places = this.items.map(({ target }) => cabinet.anchorOf(target));
      const { x: across, y: up } = places[from]!;
      const pitch = x ? CABINET.width : CABINET.pitch;
      return places.findIndex((place) =>
        x
          ? Math.abs((place.x - across) * x - pitch) < 1 && Math.abs(place.y - up) < 1
          : Math.abs((place.y - up) * y - pitch) < 1 && Math.abs(place.x - across) < 1,
      );
    }
    // Folders are numbered from front to back.
    if (at.level === 'drawer') return from + x + y;
    if (cabinet.folderView === 'flick') return from + (x || y);
    return from + (x || -y);
  }

  private fingers(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.max(1, a.distanceTo(b)) : 1;
  }
}

function samePlace(a: CabinetPlace, b: CabinetPlace): boolean {
  if (a.level === 'room' || b.level === 'room') return a.level === b.level;
  if (a.level !== b.level || a.drawerId !== b.drawerId) return false;
  if (a.level === 'folder') return a.folderId === (b as typeof a).folderId;
  return a.level === 'drawer' || (a.slot ?? 0) === ((b as typeof a).slot ?? 0);
}
