import type { ReadingSession } from '@turner/reading';
import { BankersLamp, type Beam, DeskWood, FountainPen } from '@turner/scene/desk-things';
import { Joiner } from '@turner/shelf/parts';
import {
  Box3,
  type BufferAttribute,
  type BufferGeometry,
  Color,
  Group,
  MathUtils,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  Quaternion,
  Raycaster,
  type Scene,
  SpotLight,
  type Texture,
  Vector2,
  Vector3,
} from 'three';

/** Of its top, cm. */
export const TOP = { width: 140, depth: 64, thickness: 4 };
const HEIGHT = 74;
/** Where a notebook is read. */
export const PLACE = new Vector3(4, 0, -8);
/** From the spine of the notebook. */
const LAMP = { x: -19.2, z: 0, turn: 1.5, scale: 0.53 };
/** Even on both pages, whose left upper corner is below it. Shadows are those of what is lower than the glass. */
const LIGHT = {
  from: new Vector3(-17.6, 49.6, -9.9),
  to: new Vector3(-3.9, 0, -4.2),
  near: 37.5,
  far: 140,
};
/** What there is of the lamp from side to side, from behind to the front and up, from the spine of the notebook, cm. */
export const LAMP_BOX = new Box3(new Vector3(-25.6, 0, -7.1), new Vector3(-13.6, 20, 7.3));
/** The one light serves an open folder too, wherever that hangs, and goes along with a notebook that is carried. */
const FOLDER_LIGHT = {
  color: new Color('#ffe2b8'),
  angle: 0.62,
  penumbra: 0.8,
  decay: 2,
  near: 30,
  far: 220,
  intensity: 48_000,
};
const PAGE_LIGHT = {
  color: new Color(1, 0.86, 0.67),
  angle: 0.74,
  penumbra: 0.95,
  decay: 1.5,
  near: LIGHT.near,
  far: LIGHT.far,
  intensity: 1650,
};
/** The desk stands this far behind open drawers, what is seen of them, and an open folder, cm. */
const ROOM = { drawers: 8, picture: 3, folder: 3 };
/** How light the room is with the sun in it: `environmentIntensity`. */
const DAY = 0.7;
const PEN = { x: 21, z: 1, turn: 0.13 };
/** Travel in pixels that turns a click into a drag. */
const DRAG = 6;
/** Shadows as fine as this are for large screens, and so is the finer picture of the wood. */
const FINE = 1024;
/** `renderOrder`. That of the room is 0. */
const ORDER = { things: -2, top: -1 };
/** The lamp is out of reach from further away than this, cm. */
const REACH = 190;

/**
 * Where the back edge of a desk is that stands as close as it can behind open drawers without being seen: how far along
 * `out`.
 *
 * @param front the plane that open drawers do not reach beyond
 * @param top height of the desk
 */
export function edgeBehind(
  front: { out: Vector3; distance: number },
  camera: PerspectiveCamera,
  top: number,
): number {
  const edge = front.distance + ROOM.drawers;
  const eye = camera.getWorldPosition(new Vector3());
  // Along the lower edge of the picture.
  const ray = new Vector3(0, -1, 0.5).unproject(camera).sub(eye);
  if (eye.y <= top || ray.y >= 0) return edge;
  eye.addScaledVector(ray, (top - eye.y) / ray.y);
  return Math.max(edge, eye.dot(front.out) + ROOM.picture);
}

interface Hanging {
  share: number;
  /** Its middle: x to the right, y up the page, z out of it. */
  pose: { position: Vector3; quaternion: Quaternion };
  size: { width: number; height: number };
  light: { from: Vector3; to: Vector3 };
}

/** The room that the desk stands in. */
export interface DeskSurroundings {
  /** A folder that hangs open in the air, how much of it there is, and where a lamp for it should be. */
  readonly hanging?: Hanging;
  /** Set from here: 1 if the room should be as light as it is without a folder. */
  awake?: number;
  /** Set from here: the top of the desk in world space, once the reader is on the way to it. */
  before?: Box3 | undefined;
  /** Holds its lights: the sun through the windows, and a lamp in the evening. */
  readonly object: Object3D;
  readonly environment: Texture | null;
  readonly environmentIntensity: number;
}

export interface WritingDeskOptions {
  shadowMap: number;
  lit: boolean;
  camera: PerspectiveCamera;
  /** Receives the clicks that switch the lamp. They reach nobody else. */
  element: HTMLElement;
  /** The reader has switched the lamp. */
  onSwitch(on: boolean): void;
}

/**
 * A desk in the room of the cabinets, with a banker's lamp, a pen and a place to read and write at. Its top is at
 * y = 0, its front toward +z.
 */
export class WritingDesk extends Group {
  readonly lamp: BankersLamp;
  readonly pen: FountainPen;
  /** The spine of the open notebook goes here. */
  readonly bookAnchor = new Group();
  surroundings: DeskSurroundings | undefined;
  /** Where in the world a notebook is that is on its way to or from the desk. */
  carried: Vector3 | undefined;
  /** What the reader has in hand here, which may be in front of the lamp. */
  book: Pick<ReadingSession, 'distanceAt' | 'pointerLeft'> | undefined;
  readonly #beam: Beam = {
    ...FOLDER_LIGHT,
    color: new Color(),
    intensity: 0,
    from: new Vector3(),
    to: new Vector3(),
  };
  readonly #wood: DeskWood;
  readonly #options: WritingDeskOptions;
  readonly #abort = new AbortController();
  readonly #raycaster = new Raycaster();
  /** The pointer went down on the lamp, here. */
  #pressed: { id: number; x: number; y: number } | undefined;
  #pointed = false;
  /** Where the nib is wanted, in the space of `bookAnchor`; undefined for a pen that is put down. */
  #nib: Vector3 | undefined;
  #strokes = 0;
  /** Lights of the room, and what they are for everything else. */
  readonly #dimmed = new Map<SpotLight, number>();
  #time = 0;

  constructor(options: WritingDeskOptions) {
    super();
    this.#options = options;
    this.lamp = new BankersLamp({ ...options, beam: LIGHT });
    const { room } = this.lamp;
    this.pen = new FountainPen(room);
    this.#wood = new DeskWood({ room, fine: options.shadowMap >= FINE });
    const timber = new Mesh(joinery(), this.#wood);
    timber.castShadow = timber.receiveShadow = true;
    // Drawn unseen too: its pictures are then on the graphics card before a reader comes near.
    timber.frustumCulled = false;
    timber.renderOrder = ORDER.top;
    this.lamp.switch(options.lit, { immediate: true });
    this.lamp.position.set(LAMP.x, 0, LAMP.z);
    this.lamp.rotation.y = LAMP.turn;
    this.lamp.scale.setScalar(LAMP.scale);
    this.bookAnchor.position.copy(PLACE);
    this.bookAnchor.add(this.lamp, this.pen);
    this.add(timber, this.bookAnchor);
    this.#rest(this.pen.position, this.pen.quaternion);
    this.#listen(options.element);
  }

  /** Fetches the pictures of its wood. */
  load(): Promise<void> {
    return this.#wood.load();
  }

  /**
   * Comes up behind a reader who stands at an open drawer, out of the picture, for the way to it to be short.
   *
   * @param front the plane that open drawers do not reach beyond
   */
  standBefore(
    { out, distance }: { out: Vector3; distance: number },
    camera: PerspectiveCamera,
  ): void {
    const table = this.parent!;
    table.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const eye = camera.getWorldPosition(new Vector3());
    const top = table.getWorldPosition(new Vector3()).y;
    let edge = edgeBehind({ out, distance }, camera, top);
    const { hanging } = this.surroundings ?? {};
    if (hanging && hanging.share > 0) {
      const { pose, size } = hanging;
      const near = new Vector3(0, -size.height / 2, 0).applyQuaternion(pose.quaternion);
      edge = Math.max(edge, near.add(pose.position).dot(out) + ROOM.folder);
    }
    const across = new Vector3().crossVectors(UP, out);
    const at = new Vector3(0, top, 0)
      .addScaledVector(out, edge + TOP.depth / 2)
      .addScaledVector(across, eye.dot(across) - PLACE.x);
    this.standAt(at);
  }

  /** @param at the middle of its top, in world space */
  standAt(at: Vector3): void {
    this.parent!.updateWorldMatrix(true, false);
    this.parent!.worldToLocal(this.position.copy(at));
    this.updateMatrixWorld(true);
    this.redrawShadows();
  }

  /** Goes back to where it is out of the way. */
  standAside(): void {
    if (this.surroundings) Object.assign(this.surroundings, { awake: 0, before: undefined });
    this.position.set(0, 0, 0);
    this.updateMatrixWorld(true);
    this.redrawShadows();
  }

  /**
   * Has the scene that it stands in light what lies on it as the room does, and the lamp, by way of the paper.
   *
   * @param near 1 for a reader who sits at it, whose eyes are used to the lamp; 0 for one before the cabinets
   */
  light(scene: Scene, near: number): void {
    const { surroundings, lamp } = this;
    if (!surroundings) return;
    surroundings.awake = near;
    surroundings.before = near > 0 ? this.#cover() : undefined;
    this.#shadeFromRoom();
    lamp.room.daylight = Math.min(1, surroundings.environmentIntensity / DAY);
    scene.environment = surroundings.environment;
    this.#aim(near);
    this.#putFirst();
    const sitting = surroundings.environmentIntensity * 0.5 + 0.12 * lamp.level;
    scene.environmentIntensity = MathUtils.lerp(surroundings.environmentIntensity, sitting, near);
  }

  /** Call when what `light` was for is drawn. */
  unlight(): void {
    for (const [light, intensity] of this.#dimmed) light.intensity = intensity;
    this.#dimmed.clear();
  }

  /**
   * Holds the pen over a place, as if writing there; without one it is put down.
   *
   * @param at in the space of `bookAnchor`
   */
  write(at?: Vector3): void {
    this.#nib = at?.clone();
  }

  /** A letter has been written. */
  stroke(): void {
    this.#strokes = 1;
  }

  /** True while there is something new to see. */
  step(dt: number): boolean {
    const changed = [this.lamp.step(dt), this.#wood.step(dt), this.#movePen(dt)];
    return changed.includes(true);
  }

  /** Has shadows drawn again with the next picture. */
  redrawShadows(): void {
    this.lamp.light.shadow.needsUpdate = true;
  }

  dispose(): void {
    this.#abort.abort();
    this.lamp.dispose();
    this.pen.dispose();
    this.traverse((object) => object instanceof Mesh && object.geometry.dispose());
    this.#wood.dispose();
  }

  /** Has what lies on the desk drawn before it, and both before the room, for nothing to be lit that is not seen. */
  #putFirst(): void {
    this.bookAnchor.traverse((object) => {
      if (!(object instanceof Mesh) || object.renderOrder !== 0) return;
      const { material } = object as Mesh;
      if (![material].flat().some(({ transparent }) => transparent))
        object.renderOrder = ORDER.things;
    });
  }

  #cover(): Box3 {
    const { width, depth, thickness } = TOP;
    const half = new Vector3(width, 0, depth).divideScalar(2);
    return new Box3(half.clone().negate().setY(-thickness), half).applyMatrix4(this.matrixWorld);
  }

  /** Lights the folder, the page, or on the way between them the notebook, always as brightly as either end does. */
  #aim(near: number): void {
    const { lamp, carried } = this;
    const { smoothstep, lerp } = MathUtils;
    const { hanging } = this.surroundings!;
    const shown = hanging?.share ?? 0;
    const beam = this.#beam;
    const before = [beam.from.clone(), beam.to.clone()] as const;
    const page = {
      from: this.bookAnchor.localToWorld(LIGHT.from.clone()),
      to: this.bookAnchor.localToWorld(LIGHT.to.clone()),
    };
    const folder = hanging && shown > 0 ? hanging.light : page;

    if (carried) {
      beam.to.lerpVectors(folder.to, carried, smoothstep(near, 0, 0.35));
      // No nearer to the notebook while that is over the desk than when it lies there.
      page.from.y += carried.y - page.to.y;
      page.to.y = carried.y;
      beam.to.lerp(page.to, smoothstep(near, 0.6, 1));
    } else beam.to.lerpVectors(folder.to, page.to, near);
    const over = folder.from.clone().sub(folder.to);
    const overPage = page.from.sub(page.to);
    const onFolder = (shown * FOLDER_LIGHT.intensity) / over.length() ** FOLDER_LIGHT.decay;
    const onPage = (lamp.level * PAGE_LIGHT.intensity) / overPage.length() ** PAGE_LIGHT.decay;
    over.lerp(overPage, near);
    beam.from.addVectors(beam.to, over);

    beam.color.lerpColors(FOLDER_LIGHT.color, PAGE_LIGHT.color, near);
    for (const key of ['angle', 'penumbra', 'decay', 'near', 'far'] as const)
      beam[key] = lerp(FOLDER_LIGHT[key], PAGE_LIGHT[key], near);
    beam.intensity = lerp(onFolder, onPage, near) * over.length() ** beam.decay;
    lamp.lend(beam, 1);
    if (
      beam.intensity > 0 &&
      before[0].distanceTo(beam.from) + before[1].distanceTo(beam.to) > 1e-3
    )
      this.redrawShadows();
  }

  /**
   * The wider the view of the cabinets, the wider the sun and the lamp there shine, in the end on the desk too, where
   * paper would then be lit twice. So there are none for a reader who looks at the desk.
   */
  #shadeFromRoom(): void {
    this.unlight();
    const { camera } = this.#options;
    const eye = this.worldToLocal(camera.getWorldPosition(new Vector3()));
    const ahead = this.worldToLocal(camera.localToWorld(new Vector3(0, 0, -1))).sub(eye);
    if (ahead.y >= 0 || eye.y <= 0) return;
    const seen = eye.addScaledVector(ahead, -eye.y / ahead.y);
    const beside = Math.max(Math.abs(seen.x) - TOP.width / 2, Math.abs(seen.z) - TOP.depth / 2);
    const share = MathUtils.smoothstep(beside, 0, 60);
    if (share === 1) return;
    this.surroundings!.object.traverse((light) => {
      if (!(light instanceof SpotLight) || light === this.lamp.light) return;
      this.#dimmed.set(light, light.intensity);
      light.intensity *= share;
    });
  }

  #rest(position: Vector3, quaternion: Quaternion): void {
    position.set(PEN.x, 0.62, PEN.z);
    quaternion.setFromAxisAngle(UP, PEN.turn);
  }

  #movePen(dt: number): boolean {
    const { position, quaternion } = this.pen;
    if (this.#nib) {
      this.#time += dt;
      this.#strokes = Math.max(0, this.#strokes - dt * 5);
      const wiggle = 0.16 * this.#strokes;
      goal.copy(this.#nib);
      goal.x += wiggle * Math.sin(this.#time * 31);
      goal.z += wiggle * Math.cos(this.#time * 43);
      goal.y += 0.12 + 0.35 * (1 - this.#strokes);
      turn.copy(WRITING);
    } else this.#rest(goal, turn);
    const far = position.distanceTo(goal) + quaternion.angleTo(turn);
    if (far < 1e-3) {
      position.copy(goal);
      quaternion.copy(turn);
      return this.#strokes > 0;
    }
    const share = 1 - Math.exp(-dt * (this.#nib ? 11 : 6));
    position.lerp(goal, share);
    // Lifted on its way, and not drawn through the notebook.
    position.y = Math.max(position.y, Math.min(goal.y + 6, 0.16 * far + goal.y));
    quaternion.slerp(turn, share);
    return true;
  }

  #listen(element: HTMLElement): void {
    const options = { capture: true, signal: this.#abort.signal };
    const swallow = (event: Event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
    };
    element.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0 || !event.isPrimary || !this.#isOnLamp(event)) return;
        this.#pressed = { id: event.pointerId, x: event.clientX, y: event.clientY };
        swallow(event);
      },
      options,
    );
    element.addEventListener(
      'pointerup',
      (event) => {
        const pressed = this.#pressed;
        if (pressed?.id !== event.pointerId) return;
        this.#pressed = undefined;
        swallow(event);
        if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > DRAG) return;
        const on = !this.lamp.on;
        this.lamp.switch(on);
        this.#options.onSwitch(on);
      },
      options,
    );
    element.addEventListener('pointercancel', () => (this.#pressed = undefined), options);
    element.addEventListener('click', (event) => this.#isOnLamp(event) && swallow(event), options);
    element.addEventListener(
      'pointermove',
      (event) => {
        const pointed =
          event.pointerType === 'mouse' && event.buttons === 0 && this.#isOnLamp(event);
        if (!pointed && !this.#pointed) return;
        this.#pointed = pointed;
        element.style.cursor = pointed ? 'pointer' : '';
        if (!pointed) return;
        this.book?.pointerLeft();
        event.stopImmediatePropagation();
      },
      options,
    );
  }

  #isOnLamp({ clientX, clientY }: MouseEvent): boolean {
    const { camera, element } = this.#options;
    this.lamp.getWorldPosition(goal);
    if (!this.visible || goal.distanceTo(camera.position) > REACH) return false;
    const { left, top, width, height } = element.getBoundingClientRect();
    pointer.set(((clientX - left) / width) * 2 - 1, 1 - ((clientY - top) / height) * 2);
    this.#raycaster.setFromCamera(pointer, camera);
    return this.lamp.isHit(this.#raycaster, this.book?.distanceAt(clientX, clientY) ?? undefined);
  }
}

/** The edge of the top, from below: how far it stands out, and its height, cm. A thumb moulding over a cove. */
const EDGE = 2.6;
/** Vertices of a board of a `Joiner`. */
const BOARD = 24;
const EDGE_PROFILE = [
  [0, -4],
  [1, -4],
  [1, -3.55],
  [1.06, -3.2],
  [1.24, -2.9],
  [1.52, -2.68],
  [1.9, -2.6],
  [1.9, -2.38],
  [2.32, -2.3],
  [2.56, -2],
  [2.6, -1.6],
  [2.5, -1.15],
  [2.22, -0.75],
  [1.82, -0.47],
  [1.4, -0.32],
  [1.02, -0.28],
  [0.98, -0.05],
  [0.92, 0],
  [0, 0],
] as [number, number][];

/**
 * Where the boards of the top are cut from the figure (see `DeskWood`), from behind to the front, cm: how far from the
 * middle its left end is, which has to be in the picture as the figure is shorter than the desk, and which part of it is
 * taken across the grain. Its right end is dark, and mirrored there it would look like a pair of eyes.
 */
const VENEERS = [
  { seam: 10, from: 20, to: 40 },
  { seam: 0, from: 0, to: 20 },
  { seam: -11, from: 31, to: 11 },
];

/** @param top a geometry that begins with the boards */
function veneer(top: BufferGeometry, each: number): BufferGeometry {
  const { position, uv } = top.attributes as { position: BufferAttribute; uv: BufferAttribute };
  VENEERS.forEach(({ seam, from, to }, i) => {
    const vertices = Array.from({ length: each }, (_, k) => i * each + k);
    const across = vertices.map((k) => position.getZ(k));
    const [near, far] = [Math.max(...across), Math.min(...across)];
    for (const k of vertices) {
      const v = MathUtils.mapLinear(position.getZ(k), far, near, from, to);
      uv.setXY(k, (position.getX(k) - seam) / 100, v / 100);
    }
  });
  return top;
}

function joinery(): BufferGeometry {
  const { width, depth, thickness } = TOP;
  const boards = VENEERS.length;
  const joiner = new Joiner();
  const [right, front] = [width / 2 - EDGE, depth / 2 - EDGE];
  const board = (2 * front) / boards;
  for (let i = 0; i < boards; i++)
    joiner.board(
      [-right, -thickness, -front + i * board],
      [right, 0, -front + (i + 1) * board],
      0,
      0.05,
    );
  joiner.moulding(
    EDGE_PROFILE,
    [
      [-right, front],
      [right, front],
      [right, -front],
      [-right, -front],
    ],
    0,
    true,
  );
  const [x, z] = [width / 2 - 8, depth / 2 - 7];
  for (const side of [-1, 1]) {
    joiner.board([-x, -14, side * z - 1.2], [x, -thickness, side * z + 1.2], 0);
    joiner.board([side * x - 1.2, -14, -z], [side * x + 1.2, -thickness, z], 2);
    for (const end of [-1, 1])
      joiner.board(
        [end * x - 3, -HEIGHT, side * z - 3],
        [end * x + 3, -thickness, side * z + 3],
        1,
        0.5,
      );
  }
  return veneer(joiner.build(), BOARD);
}

const UP = new Vector3(0, 1, 0);
/** As a right hand holds it. */
const WRITING = new Quaternion()
  .setFromAxisAngle(UP, 0.62)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.9));
const goal = new Vector3();
const turn = new Quaternion();
const pointer = new Vector2();
