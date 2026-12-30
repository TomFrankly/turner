import { BankersLamp, type Beam, DeskWood, FountainPen } from '@turner/scene/desk-things';
import { Joiner } from '@turner/shelf/parts';
import {
  Box3,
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
const TOP = { width: 420, depth: 120, thickness: 4, boards: 4 };
const HEIGHT = 74;
/** Where a notebook is read: far enough from the middle for a folder to lie open there. */
const PLACE = new Vector3(-128, 0, 6);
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
/** For an open folder, from behind on the right; the lamp is out of its reach. */
const OVERHEAD = new Vector3(46, 105, -52);
const FOLDER_LIGHT: Beam = {
  from: new Vector3(),
  to: new Vector3(),
  color: new Color('#ffe2b8'),
  intensity: 42_000,
  angle: 0.62,
  penumbra: 0.8,
  decay: 2,
  near: 30,
  far: 220,
};
/** How light the room is with the sun in it: `environmentIntensity`. */
const DAY = 0.7;
const PEN = { x: 21, z: 1, turn: 0.13 };
/** Travel in pixels that turns a click into a drag. */
const DRAG = 6;
/** Shadows as fine as this are for large screens, and so is the finer picture of the wood. */
const FINE = 1024;
/** The lamp is out of reach from further away than this, cm. */
const REACH = 190;

/** The room that the desk stands in. */
export interface DeskSurroundings {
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
 * A long desk in the room of the cabinets, with a banker's lamp, a pen and a place to read and write at. Its top is at
 * y = 0, its front toward +z, and in the middle there is room for an open folder.
 */
export class WritingDesk extends Group {
  readonly lamp: BankersLamp;
  readonly pen: FountainPen;
  /** The spine of the open notebook goes here. */
  readonly bookAnchor = new Group();
  surroundings: DeskSurroundings | undefined;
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
   * Has the scene that it stands in light what lies on it as the room does, and the lamp, by way of the paper.
   *
   * @param near 1 for a reader who sits at it, whose eyes are used to the lamp; 0 for one before the cabinets
   */
  light(scene: Scene, near: number): void {
    const { surroundings, lamp } = this;
    if (!surroundings) return;
    this.#shadeFromRoom();
    lamp.room.daylight = Math.min(1, surroundings.environmentIntensity / DAY);
    scene.environment = surroundings.environment;
    this.localToWorld(FOLDER_LIGHT.from.copy(OVERHEAD));
    this.getWorldPosition(FOLDER_LIGHT.to);
    // In the evening the room adds next to nothing.
    FOLDER_LIGHT.intensity = MathUtils.lerp(
      54_000,
      42_000,
      Math.min(1, surroundings.environmentIntensity / 0.7),
    );
    lamp.lend(FOLDER_LIGHT, 1 - MathUtils.smoothstep(near, 0.2, 0.8));
    const sitting = surroundings.environmentIntensity * 0.5 + 0.12 * lamp.level;
    // What is carried from the one to the other passes through the light of neither.
    const between = 1 + 1.8 * near * (1 - near);
    scene.environmentIntensity =
      MathUtils.lerp(surroundings.environmentIntensity, sitting, near) * between;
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
        if (pointed) event.stopImmediatePropagation();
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
    return this.lamp.isHit(this.#raycaster);
  }
}

/** The edge of the top, from below: how far it stands out, and its height, cm. A thumb moulding over a cove. */
const EDGE = 2.6;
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

function joinery() {
  const { width, depth, thickness, boards } = TOP;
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
  const [x, z] = [width / 2 - 12, depth / 2 - 10];
  for (const side of [-1, 1]) {
    joiner.board([-x, -14, side * z - 1.2], [x, -thickness, side * z + 1.2], 0);
    joiner.board([side * x - 1.2, -14, -z], [side * x + 1.2, -thickness, z], 2);
    for (const end of [-1, 1])
      joiner.board(
        [end * x - 4, -HEIGHT, side * z - 4],
        [end * x + 4, -thickness, side * z + 4],
        1,
        0.5,
      );
  }
  return joiner.build();
}

const UP = new Vector3(0, 1, 0);
/** As a right hand holds it. */
const WRITING = new Quaternion()
  .setFromAxisAngle(UP, 0.62)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.9));
const goal = new Vector3();
const turn = new Quaternion();
const pointer = new Vector2();
