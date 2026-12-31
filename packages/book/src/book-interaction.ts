import {
  Matrix4,
  Ray,
  Raycaster,
  Vector2,
  Vector3,
  type Camera,
  type Intersection,
  type Object3D,
} from 'three';
import type { CoverSide } from './book-model.ts';
import type { BookObject } from './book-object.ts';
import { hingeAngle, pagePoint } from './drag-mapping.ts';
import type { FlyingLeaf } from './flying-leaf.ts';
import type { Side } from './leaf-ledger.ts';

/** A place on a page: `x` and `y` run from 0 to 1, from its left and upper edges. */
export interface PagePlace {
  page: number;
  x: number;
  y: number;
}

export interface BookInteractionOptions {
  /** Called when the pointer takes hold of the book and when it lets go. */
  onActiveChange?: (active: boolean) => void;
  /** Places on the pages that lead somewhere: a click there does not turn the page. */
  links?: {
    has(at: PagePlace): boolean;
    follow(at: PagePlace): void;
    /** What the pointer looks like over one; a hand unless given. */
    cursor?(at: PagePlace): string;
    /** Whether a mouse that drags from one has another use than to turn the page. */
    holds?(at: PagePlace): boolean;
  };
  /** Lift the corner of a page under a hovering mouse. Default true. */
  cornerLift?: boolean;
}

/** Pages can be taken anywhere beyond this fraction of their width; nearer the spine is left alone. */
export const GRAB_FROM = 0.3;
/** A press this near to an outer corner of an open page takes the page, whatever else it is on, cm. */
const BESIDE = 1.2;
/** A page taken from beside its corner is held this far in from that: a share of its width and height. */
const PINCH = 0.015;
/** A press shorter and stiller than this is a click. */
const CLICK_TIME = 350;
/** From this share of its width on a page turns when it is pressed for longer too, if it is not moved. */
const EDGE = 0.8;
const CLICK_DISTANCE = 6;

/** A page let go while the pointer moves faster than this turns the way it was thrown, cm/s. */
const FLICK_SPEED = 20;
/** A pointer that has been still for this long is no longer throwing, ms. */
const FLICK_MEMORY = 90;

type Hit =
  | { kind: 'page'; side: Side; u: number; v: number; point: Vector3 }
  | { kind: 'cover'; side: CoverSide; point: Vector3 };

type Grab =
  | {
      kind: 'page';
      leaf: FlyingLeaf;
      from: Side;
      atEdge: boolean;
      radius: number;
      leftY: number;
      rightY: number;
    }
  | { kind: 'cover'; side: CoverSide; radius: number; z: number; offset: number };

/** Pointer control of a book: drag, flick or click its pages and covers. */
export class BookInteraction {
  enabled = true;

  private readonly book: BookObject;
  private readonly camera: Camera;
  private readonly element: HTMLElement;
  private readonly options: BookInteractionOptions;
  private readonly raycaster = new Raycaster();
  /** The pointer's ray in book-local space. */
  private readonly ray = new Ray();
  private readonly toLocal = new Matrix4();
  private readonly pointer = new Vector2();
  private readonly target = new Vector3();
  private readonly hits: Intersection[] = [];
  private readonly abort = new AbortController();

  private grab: Grab | null = null;
  private pointerId = -1;
  private pressTime = 0;
  private pressX = 0;
  private pressY = 0;
  private moved = false;
  /** The link under a press that may yet turn out to be a drag. */
  private pressed: { pointerId: number; link: PagePlace } | null = null;
  /** Smoothed sideways speed of the held point, cm/s, and when it was last measured. */
  private speed = 0;
  private lastX = 0;
  private lastTime = 0;
  private peek: { leaf: FlyingLeaf; side: Side; foot: boolean } | null = null;
  private cursor = '';
  /** Where a pointer without a button pressed was last, px. */
  private hovering: { clientX: number; clientY: number } | null = null;
  private readonly touchAction: string;

  constructor(
    book: BookObject,
    camera: Camera,
    element: HTMLElement,
    options: BookInteractionOptions = {},
  ) {
    this.book = book;
    this.camera = camera;
    this.element = element;
    this.options = options;
    this.touchAction = element.style.touchAction;
    element.style.touchAction = 'none';
    // Capturing puts `active` up before camera controls on the same element see the event.
    const listen = { signal: this.abort.signal, capture: true };
    element.addEventListener('pointerdown', this.onPointerDown, listen);
    element.addEventListener('pointermove', this.onPointerMove, listen);
    element.addEventListener('pointerup', this.onPointerUp, listen);
    element.addEventListener('pointercancel', this.onPointerCancel, listen);
    element.addEventListener('lostpointercapture', this.onPointerCancel, listen);
    element.addEventListener('pointerleave', this.onPointerLeave, listen);
  }

  /** True while the pointer owns a page or cover, so that camera controls stand down. */
  get active(): boolean {
    return this.grab !== null;
  }

  dispose(): void {
    this.abort.abort();
    this.letGo();
    this.setPeek(null);
    this.setCursor('');
    this.element.style.touchAction = this.touchAction;
  }

  /** Lets go of what a press took hold of, as the press is for something else. */
  cancel(): void {
    this.pressed = null;
    this.letGo();
  }

  /**
   * How far from the eye the book is at a place in the window; `Infinity` for one beside a page that is still for the
   * page, and null where the pointer has nothing to do with the book.
   */
  distanceAt(clientX: number, clientY: number): number | null {
    this.aim({ clientX, clientY });
    const { binding, leftBlock, rightBlock } = this.book;
    const parts = [binding, ...[leftBlock, rightBlock].filter((block) => block.tangible)];
    const distances = parts.flatMap((part) => this.first(part)?.distance ?? []);
    if (distances.length > 0) return Math.min(...distances);
    return this.cornerBeside() ? Infinity : null;
  }

  /** Whether a place in the window is on or beside an outer corner of an open page, where it is taken. */
  isAtCorner(clientX: number, clientY: number): boolean {
    this.aim({ clientX, clientY });
    return this.cornerBeside() !== null;
  }

  /** The pointer is on something in front of the book now. */
  leave(): void {
    this.onPointerLeave();
  }

  /** Looks again at what is under a pointer that has not moved, after that has changed its meaning. */
  refresh(): void {
    if (this.hovering && this.enabled && !this.grab) this.hover(this.hovering);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.enabled || this.grab || event.button !== 0 || !event.isPrimary) return;
    this.pressTime = event.timeStamp;
    this.pressX = event.clientX;
    this.pressY = event.clientY;
    const link = this.linkAt(event.clientX, event.clientY);
    this.pressed = link && { pointerId: event.pointerId, link };
    if (link && event.pointerType !== 'touch' && this.options.links?.holds?.(link)) return;
    const hit = this.handle();
    if (!hit) return;
    this.grab = hit.kind === 'page' ? this.takePage(hit) : this.takeCover(hit);
    if (!this.grab) return;
    this.pointerId = event.pointerId;
    this.moved = false;
    this.speed = 0;
    this.lastX = hit.point.x;
    this.lastTime = event.timeStamp;
    // Synthetic events have no pointer to capture.
    try {
      this.element.setPointerCapture(event.pointerId);
    } catch {
      /* the drag still works within the element */
    }
    this.setCursor('grabbing');
    this.options.onActiveChange?.(true);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.enabled) return;
    if (!this.grab) {
      if (event.buttons === 0 && event.pointerType !== 'touch') this.hover(event);
      return;
    }
    if (event.pointerId !== this.pointerId) return;
    if (!this.moved) {
      const distance = Math.hypot(event.clientX - this.pressX, event.clientY - this.pressY);
      if (distance < CLICK_DISTANCE) return;
      this.moved = true;
    }
    this.aim(event);
    this.drag(this.grab);
    if (this.grab.kind === 'page' && event.timeStamp > this.lastTime) {
      const elapsed = event.timeStamp - this.lastTime;
      const speed = ((this.target.x - this.lastX) / elapsed) * 1000;
      this.speed += (speed - this.speed) * (1 - Math.exp(-elapsed / 30));
      this.lastX = this.target.x;
      this.lastTime = event.timeStamp;
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const link = this.pressed?.pointerId === event.pointerId ? this.pressed.link : undefined;
    this.pressed = null;
    const distance = Math.hypot(event.clientX - this.pressX, event.clientY - this.pressY);
    const still = distance < CLICK_DISTANCE && !(this.grab && this.moved);
    const click = still && event.timeStamp - this.pressTime < CLICK_TIME;
    if (click && link) {
      this.letGo();
      if (this.enabled) this.options.links?.follow(link);
      return;
    }
    if (!this.grab || event.pointerId !== this.pointerId) return;
    if (event.timeStamp - this.lastTime > FLICK_MEMORY) this.speed = 0;
    this.letGo(click || (still && this.grab.kind === 'page' && this.grab.atEdge));
    if (this.enabled && event.pointerType !== 'touch') this.hover(event);
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    this.pressed = null;
    if (this.grab && event.pointerId === this.pointerId) this.letGo();
  };

  private readonly onPointerLeave = (): void => {
    this.hovering = null;
    if (!this.grab) this.setPeek(null);
  };

  private takePage(hit: Hit & { kind: 'page' }): Grab | null {
    const { book } = this;
    let leaf: FlyingLeaf | null;
    if (this.peek?.side === hit.side && this.peek.leaf.peeking) {
      leaf = this.peek.leaf;
      book.confirmGrab(leaf, hit.u, hit.v);
    } else {
      this.setPeek(null);
      leaf = book.grabLeaf(hit.side, hit.u, hit.v);
    }
    this.peek = null;
    if (!leaf) return null;
    const centre = book.pose.gutterX;
    const radius = Math.abs(hit.point.x - centre);
    const height = (side: Side) => {
      const block = side === 'left' ? book.leftBlock : book.rightBlock;
      const y = block.profile.heightAt(centre + (side === 'left' ? -radius : radius));
      return y === -Infinity ? 0 : y;
    };
    return {
      kind: 'page',
      leaf,
      from: hit.side,
      atEdge: hit.u > EDGE,
      radius,
      leftY: hit.side === 'left' ? hit.point.y : height('left'),
      rightY: hit.side === 'right' ? hit.point.y : height('right'),
    };
  }

  private takeCover(hit: Hit & { kind: 'cover' }): Grab | null {
    const { book } = this;
    this.setPeek(null);
    const swing = hit.side === 'front' ? book.model.front : book.model.back;
    if (!book.model.holdCover(hit.side, swing.value)) return null;
    const { x, y } = this.hinge(hit.side);
    // Pushing on the spine should not fling the cover about, so the lever has a least length.
    const radius = Math.max(6, Math.hypot(hit.point.x - x, hit.point.y - y));
    const grab: Grab = { kind: 'cover', side: hit.side, radius, z: hit.point.z, offset: 0 };
    grab.offset = swing.value - this.coverValue(grab);
    return grab;
  }

  private drag(grab: Grab): void {
    const { book } = this;
    if (grab.kind === 'cover') {
      book.model.holdCover(grab.side, this.coverValue(grab) + grab.offset);
      return;
    }
    pagePoint(this.ray, book.pose.gutterX, grab.radius, grab.leftY, grab.rightY, this.target);
    grab.leaf.sheet.dragTo(this.target.x, this.target.y, this.target.z);
  }

  private letGo(click = false): void {
    const { grab, book } = this;
    if (!grab) return;
    this.grab = null;
    if (this.element.hasPointerCapture(this.pointerId)) {
      this.element.releasePointerCapture(this.pointerId);
    }
    if (grab.kind === 'page') {
      const over: Side = grab.from === 'left' ? 'right' : 'left';
      let side: Side | undefined;
      if (click) side = over;
      else if (Math.abs(this.speed) > FLICK_SPEED) side = this.speed < 0 ? 'left' : 'right';
      book.releaseLeaf(grab.leaf, side, click);
    } else {
      const shut = book.model.cover.value < 0.5;
      book.model.releaseCover();
      if (click && shut) book.open();
      else if (click) book.close(grab.side);
    }
    this.setCursor('grab');
    this.options.onActiveChange?.(false);
  }

  private hinge(side: CoverSide): { x: number; y: number } {
    const { pose } = this.book;
    return side === 'front'
      ? { x: pose.leftHingeX, y: pose.leftHingeY }
      : { x: pose.rightHingeX, y: pose.rightHingeY };
  }

  /** How far open the cover would be with its held point under the pointer. */
  private coverValue(grab: Grab & { kind: 'cover' }): number {
    const { x, y } = this.hinge(grab.side);
    const angle = hingeAngle(this.ray, x, y, grab.radius, grab.z, -0.25, Math.PI + 0.25);
    return grab.side === 'front' ? angle / Math.PI : 1 - angle / Math.PI;
  }

  private hover({ clientX, clientY }: { clientX: number; clientY: number }): void {
    this.hovering = { clientX, clientY };
    const link = this.linkAt(clientX, clientY);
    const hit = this.handle();
    this.setCursor(link ? (this.options.links?.cursor?.(link) ?? 'pointer') : hit ? 'grab' : '');
    const corner =
      !link &&
      hit?.kind === 'page' &&
      hit.u > EDGE &&
      (hit.v > 0.82 || hit.v < 0.14) &&
      this.options.cornerLift !== false;
    if (!corner) {
      this.setPeek(null);
      return;
    }
    const foot = hit.v > 0.5;
    if (this.peek?.leaf.peeking && this.peek.side === hit.side && this.peek.foot === foot) return;
    this.setPeek(null);
    if (!this.book.state.settled) return;
    const v = foot ? 0.985 : 0.015;
    const leaf = this.book.grabLeaf(hit.side, 0.985, v, true);
    if (!leaf) return;
    this.peek = { leaf, side: hit.side, foot };
    const { pageHeight } = this.book.dimensions;
    const inward = hit.side === 'left' ? 1 : -1;
    leaf.sheet.dragTo(
      leaf.edge.x + inward * 0.55,
      leaf.edge.y + 1.1,
      (v - 0.5) * pageHeight + (foot ? -0.35 : 0.35),
    );
  }

  private setPeek(peek: null): void {
    if (this.peek?.leaf.peeking) this.book.endPeek();
    this.peek = peek;
  }

  private setCursor(cursor: string): void {
    // Others set it too, on their way over the same element.
    if (cursor === this.cursor && (!cursor || cursor === this.element.style.cursor)) return;
    this.cursor = cursor;
    this.element.style.cursor = cursor;
  }

  /** The link at a place in the window, if there is one. */
  linkAt(clientX: number, clientY: number): PagePlace | null {
    const place = this.placeAt(clientX, clientY);
    return place && this.options.links?.has(place) ? place : null;
  }

  /** The place on a page that is at a place in the window, if there is one. Points the rays there. */
  placeAt(clientX: number, clientY: number): PagePlace | null {
    this.aim({ clientX, clientY });
    const hit = this.pick(0);
    if (hit?.kind !== 'page') return null;
    const { leftPage, rightPage } = this.book.state;
    const page = hit.side === 'left' ? leftPage : rightPage;
    if (page === null) return null;
    return { page, x: hit.side === 'left' ? 1 - hit.u : hit.u, y: hit.v };
  }

  /** Points the rays through the pointer. */
  private aim(event: { clientX: number; clientY: number }): void {
    const bounds = this.element.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((event.clientY - bounds.top) / bounds.height) * 2,
    );
    this.camera.updateMatrixWorld();
    this.book.updateWorldMatrix(true, true);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.toLocal.copy(this.book.local.matrixWorld).invert();
    this.ray.copy(this.raycaster.ray).applyMatrix4(this.toLocal);
  }

  /** What a press takes hold of: a page also from beside its corners. */
  private handle(): Hit | null {
    const hit = this.pick();
    return hit?.kind === 'page' ? hit : (this.cornerBeside() ?? hit);
  }

  /** The outer corner of an open page that the pointer is next to. */
  private cornerBeside(): (Hit & { kind: 'page' }) | null {
    const { book, ray } = this;
    if (book.state.phase !== 'open') return null;
    // Also while a leaf is in the air, over the pages that lie there.
    const { restingLeft, restingRight } = book.model.ledger;
    let nearest: (Hit & { kind: 'page' }) | null = null;
    let least = BESIDE;
    for (const [side, page, block] of [
      ['left', restingLeft * 2 - 1, book.leftBlock],
      ['right', restingRight * 2, book.rightBlock],
    ] as const) {
      if (!block.tangible) continue;
      for (const foot of [0, 1]) {
        const point = book.placeOnPage(page, side === 'left' ? 0 : 1, foot, new Vector3());
        if (!point) continue;
        book.local.worldToLocal(point);
        const along = (point.y - ray.origin.y) / ray.direction.y;
        if (!(along > 0)) continue;
        const { x, z } = ray.at(along, this.target);
        const far = Math.hypot(x - point.x, z - point.z);
        if (far >= least) continue;
        least = far;
        nearest = { kind: 'page', side, u: 1 - PINCH, v: foot ? 1 - PINCH : PINCH, point };
      }
    }
    return nearest;
  }

  /** What the pointer is over; pages only from `grabFrom` of their width outward. */
  private pick(grabFrom = GRAB_FROM): Hit | null {
    const { book } = this;
    const { phase } = book.state;
    const cover = this.first(book.binding);
    const left = book.leftBlock.tangible ? this.first(book.leftBlock) : null;
    const right = book.rightBlock.tangible ? this.first(book.rightBlock) : null;
    let nearest = cover;
    if (left && (!nearest || left.distance < nearest.distance)) nearest = left;
    if (right && (!nearest || right.distance < nearest.distance)) nearest = right;
    if (!nearest) return null;
    const point = book.local.worldToLocal(nearest.point.clone());

    if (phase === 'closed') return { kind: 'cover', side: book.model.coverSide, point };
    if (nearest !== cover) {
      const side: Side = nearest === left ? 'left' : 'right';
      const block = side === 'left' ? book.leftBlock : book.rightBlock;
      if (phase !== 'open' || nearest.object !== block.page || !nearest.uv) return null;
      const u = side === 'left' ? 1 - nearest.uv.x : nearest.uv.x;
      return u < grabFrom ? null : { kind: 'page', side, u, v: nearest.uv.y, point };
    }
    for (const [board, side] of [
      [book.binding.frontBoard, 'front'],
      [book.binding.backBoard, 'back'],
    ] as const) {
      let object: Object3D | null = nearest.object;
      while (object && object !== board) object = object.parent;
      if (object) return { kind: 'cover', side, point };
    }
    return null;
  }

  private first(object: Object3D): Intersection | null {
    this.hits.length = 0;
    this.raycaster.intersectObject(object, true, this.hits);
    return this.hits[0] ?? null;
  }
}
