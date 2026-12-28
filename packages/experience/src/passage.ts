import { type ClosedBookPose, newPose, type ReadingSession, transformPose } from '@turner/reading';
import type { Study } from '@turner/scene/study';
import { fromReader, type Pose, toReader } from '@turner/shelf';
import type { CameraPose } from '@turner/scene';
import { MathUtils, Matrix4, type PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Crossing } from './crossing.ts';
import type { LibraryStage } from './library-stage.ts';

/** Seconds in which the reader turns from the shelves to the desk. */
const TURN_SECONDS = 1.5;
/** For readers who ask for less motion the one view dissolves into the other instead. */
const DISSOLVE_SECONDS = 0.35;
/** Part of the turn in which the one room gives way to the other: the middle, when it goes fastest. */
const CROSSING = { from: 0.42, to: 0.6 };
/** The book may set out for the desk, or still be on its way from there, this long inside that part, s. */
const HASTE = 0.12;
/** Time constant with which the turn takes up a change of mind, s. */
const RELUCTANCE = 0.09;
/** How far to the left of the shelves the desk faces. The sun then falls the same way in both rooms. */
const AROUND = MathUtils.degToRad(55);
/** The reader sits down, cm. */
const LOWERED = 14;
/**
 * Held up before the reader at the desk, a cover is turned away from the window and the candle. It is shown this
 * much brighter there, or it would darken as the rooms change.
 */
const HAND_LIGHT = { afternoon: 1.35, evening: 1.9 };
/** Rough distances of what is seen, for how far things are smeared, cm. */
const AFAR = { shelf: 190, desk: 110 };

/**
 * The way between the shelves and the desk. They are different rooms, never drawn together: the reader turns
 * to the left with the book in the hand, and in the middle of the turn, when all but the book is a blur, the
 * library has become the study. The desk is taken to stand near the shelves, so that there is one path
 * for the eye, and what is in the hand stays in it.
 *
 * Each frame call `advance`, let the shelves take their step, and call `look`; then the book can be placed,
 * and `draw` shows it all.
 */
export class Passage {
  readonly study: Study;
  readonly #stage: LibraryStage;
  readonly #bookId: string;
  readonly #size: ClosedBookPose['size'];
  readonly #crossing: Crossing;
  readonly #still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** From the library's space to that of the study. */
  readonly #toDesk = new Matrix4();
  /** Where the shelves are looked at from. */
  readonly #home: CameraPose;
  /** The eye on its way, in the library's space, now and in the last frame. */
  readonly #eye = new Matrix4();
  readonly #before = new Matrix4();
  readonly #eyePose = { position: new Vector3(), quaternion: new Quaternion(), fov: 34 };
  readonly #book = newPose();
  readonly #toBook = new Matrix4();
  #at = 0;
  #rate: number;
  #back = false;
  #room: 'shelf' | 'desk' = 'shelf';

  constructor(
    stage: LibraryStage,
    { study, crossing }: { study: Study; crossing: Crossing },
    bookId: string,
    size: ClosedBookPose['size'],
  ) {
    this.study = study;
    this.#stage = stage;
    this.#bookId = bookId;
    this.#size = size;
    this.#rate = 1 / this.#seconds;
    this.#crossing = crossing;
    const { camera } = stage;
    this.#home = {
      position: camera.position.clone(),
      quaternion: camera.quaternion.clone(),
      fov: camera.fov,
    };
    study.setView('desk', { immediate: true });
    study.step(0);
    const { position } = study.camera;
    const facing = forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const yaw = Math.atan2(-facing.x, -facing.z) + AROUND;
    this.#toDesk
      .makeRotationY(yaw)
      .setPosition(camera.position.x, camera.position.y - LOWERED, camera.position.z)
      .multiply(scratch.makeTranslation(-position.x, -position.y, -position.z))
      .invert();
    this.#aim();
    this.#before.copy(this.#eye);
  }

  /** Seconds from now until the book may leave the hand for the desk. */
  get untilDesk(): number {
    if (this.#still) return 0;
    return Math.max(0, (CROSSING.to - this.#at) * this.#seconds - HASTE);
  }

  /** The reader is back before the shelves. */
  get returned(): boolean {
    return this.#back && this.#at === 0;
  }

  /** The book in the hand is the shelf's again, though the desk may not have quite gone from view. */
  get atShelf(): boolean {
    const { from, to } = this.#limits;
    return this.#room === 'shelf' && this.#at < (from + to) / 2;
  }

  /** Whether the shelves have to move and be looked after. */
  get needsShelf(): boolean {
    return this.#at < 1;
  }

  goBack(): void {
    this.#back = true;
  }

  /** @param remaining seconds until the book is back in the hand, if it is on its way there */
  advance(dt: number, remaining: number | undefined): void {
    const pace = 1 / this.#seconds;
    let goal = pace;
    if (this.#back) {
      goal = -pace;
      // The desk stays in view for as long as the book is away from the hand.
      const room = this.#at - this.#limits.to;
      if (this.#room === 'desk' && (remaining === undefined || remaining > HASTE) && room >= 0)
        goal = remaining === undefined ? 0 : Math.max(goal, -room / (remaining - HASTE));
    }
    const resting = this.#at === 0 || this.#at === 1;
    this.#rate = resting ? goal : goal + (this.#rate - goal) * Math.exp(-dt / RELUCTANCE);
    this.#at = MathUtils.clamp(this.#at + this.#rate * dt, 0, 1);
    this.study.step(dt);
    this.#aim();
    if (this.#at < 1) this.#stage.furniture.scene.carry(this.#bookId, this.#hand());
  }

  /** Puts the eye of either room where the reader's is, once the shelves have had their step. */
  look(): void {
    const { camera } = this.#stage;
    this.#home.position.copy(camera.position);
    this.#home.quaternion.copy(camera.quaternion);
    if (this.#at === 1) return;
    const { position, quaternion, fov } = this.#eyePose;
    place(camera, position, quaternion, fov);
    position.applyMatrix4(this.#toDesk);
    quaternion.premultiply(turn.setFromRotationMatrix(this.#toDesk));
    place(this.study.camera, position, quaternion, fov);
  }

  /** From a place in the library to the same one in the study. */
  toDesk(pose: ClosedBookPose): ClosedBookPose {
    return transformPose(pose, this.#toDesk);
  }

  /** @param onShelf where the shelves have the book */
  draw(dt: number, session: ReadingSession, onShelf: ClosedBookPose): void {
    this.#drawRooms(dt, session, onShelf);
    // The shelves know nothing of the turn, and plan with the lens they have.
    const { position, quaternion, fov } = this.#home;
    place(this.#stage.camera, position, quaternion, fov);
  }

  #drawRooms(dt: number, session: ReadingSession, onShelf: ClosedBookPose): void {
    const { from, to } = this.#limits;
    const share = MathUtils.smoothstep(this.#at, from, to);
    const desk = this.#room === 'desk';
    const camera = desk ? this.study.camera : this.#stage.camera;

    const book = desk ? session.pose(this.#book) : onShelf;
    const half = book.size.thickness / 2;
    const toBook = this.#toBook.compose(book.position, book.quaternion, unit);
    toBook.multiply(scratch.makeTranslation(0, half, 0)).invert();
    if (desk) toBook.multiply(this.#toDesk);
    toBook.multiply(this.#eye);
    const inHand = 1 - MathUtils.smoothstep(session.distance, 0, 0.45);
    const gain = desk ? MathUtils.lerp(1, HAND_LIGHT[this.#stage.furniture.scene.mood], inHand) : 1;

    // The other room comes in now: this one is drawn for the last time.
    const last = desk ? this.#back && this.#at < to : !this.#back && this.#at > from;
    const draw = (visible: boolean) => {
      if (desk) {
        session.book.visible = visible;
        this.study.draw(dt);
      } else {
        this.#stage.furniture.scene.show(this.#bookId, visible);
        this.#stage.render(dt, true);
      }
    };
    if (last) {
      this.#crossing.keep(camera, this.#eye, { toBook, gain }, draw);
      this.#room = desk ? 'shelf' : 'desk';
    } else {
      draw(true);
      if (share === (desk ? 1 : 0)) this.#crossing.release();
    }
    if (this.#at === (desk ? 1 : 0)) return;
    this.#crossing.render(
      {
        camera,
        before: this.#before,
        dt,
        toBook,
        bookHalf: extent.set(book.size.width / 2, half, book.size.height / 2),
        gain,
        distance: desk ? AFAR.desk : AFAR.shelf,
        // The picture just kept is still the one on the canvas.
        share: last ? 1 : desk ? share : 1 - share,
        plain: this.#still,
      },
      this.#eye,
    );
  }

  dispose(): void {
    this.#crossing.rest();
    this.study.controls.enabled = false;
  }

  get #seconds(): number {
    return this.#still ? DISSOLVE_SECONDS : TURN_SECONDS;
  }

  get #limits() {
    return this.#still ? { from: 0, to: 1 } : CROSSING;
  }

  /** Finds the eye between the two views. */
  #aim(): void {
    const { camera } = this.study;
    const { position, quaternion } = this.#eyePose;
    this.#before.copy(this.#eye);
    fromDesk.copy(this.#toDesk).invert();
    position.copy(camera.position).applyMatrix4(fromDesk);
    quaternion.copy(camera.quaternion).premultiply(turn.setFromRotationMatrix(fromDesk));
    const home = this.#home;
    const away = this.#still
      ? Number(this.#room === 'shelf')
      : 1 - MathUtils.smootherstep(this.#at, 0, 1);
    position.lerp(home.position, away);
    quaternion.slerp(home.quaternion, away);
    this.#eyePose.fov = MathUtils.lerp(camera.fov, home.fov, away);
    this.#eye.compose(position, quaternion, unit);
  }

  /** Where the book is held before the eye. */
  #hand(): Pose {
    const { size, home, eye } = { size: this.#size, home: this.#home, eye: this.#eye };
    const held = toReader(this.#stage.browser.presentation(size), size);
    scratch.compose(home.position, home.quaternion, unit).invert().premultiply(eye);
    transformPose(Object.assign(held, { size }), scratch);
    return fromReader(held, size);
  }
}

function place(camera: PerspectiveCamera, at: Vector3, turned: Quaternion, fov: number): void {
  camera.position.copy(at);
  camera.quaternion.copy(turned);
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}

const forward = new Vector3();
const unit = new Vector3(1, 1, 1);
const extent = new Vector3();
const turn = new Quaternion();
const scratch = new Matrix4();
const fromDesk = new Matrix4();
