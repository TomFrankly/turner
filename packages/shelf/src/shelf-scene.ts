import type {
  BookcasePlacement,
  BookPlacement,
  BookSize,
  CoverArt,
  LibraryArrangement,
  ShelfBook,
} from '@turner/core';
import type { Binding, JacketPalette } from '@turner/cover';
import {
  EventDispatcher,
  Group,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  type PerspectiveCamera,
  type PlaneGeometry,
  Quaternion,
  type Raycaster,
  Vector2,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { Atmosphere } from './atmosphere.ts';
import {
  carcaseGeometry,
  Joiner,
  ladderGeometry,
  labelHolder,
  measure,
  type Run,
  STAND,
  standGeometry,
  trim,
} from './joinery.ts';
import { caseLabels, Labels, shelfLabels } from './labels.ts';
import { bakeReflections, Lights, type Mood } from './lights.ts';
import { gliding, type Motion, moving, reversed, taking } from './motion.ts';
import { type Quality, QUALITY, Spring } from '@turner/scene';
import {
  copyPose,
  fromReader,
  LEDGE,
  outward,
  type Pose,
  pose,
  restPose,
  toReader,
} from './pose.ts';
import { findRuns, type Plan, planOf, Setting } from './setting.ts';
import { brass, Walnut } from './surfaces.ts';
import { type Volume, Volumes } from './volumes.ts';
import { type ArtworkSource, type RenewPicture, Wardrobe } from './wardrobe.ts';

/** An arrangement and, optionally, the names of the groups in it, each set on the shelf where it begins. */
export interface ShelfArrangement extends LibraryArrangement {
  shelfLabels?: readonly { bookcase: number; shelf: number; x: number; text: string }[];
}

export interface ShelfSceneOptions {
  arrangement: ShelfArrangement;
  books: readonly ShelfBook[];
  /** Finished jackets, for books that have them. */
  artwork?: ArtworkSource;
  /** Asked when the picture at a book's `coverUrl` cannot be fetched, as when the address has expired. */
  renewCover?: RenewPicture;
  /** The same for a book's icon. */
  renewIcon?: RenewPicture;
  /** `room` is a panelled library; `plain` a bookcase against a bare wall, with little to download. */
  setting?: 'room' | 'plain';
  mood?: Mood;
  quality?: Quality;
}

/** What a frame is drawn with. */
export interface ShelfView {
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
}

/** A book in the hand, or on its way there. */
export interface TakenBook {
  book: ShelfBook;
  size: BookSize;
  /**
   * World pose of the middle of the back cover, with +x to the fore-edge, +y out of the front cover and +z
   * to the foot, as a `BookObject` lies. Follows the book until `release`.
   */
  position: Vector3;
  quaternion: Quaternion;
  binding: Binding;
  palette: JacketPalette;
  /** Resolves once the book has arrived where it is to be held. */
  settled: Promise<void>;
  /** The same design at reading resolution, for `BookObjectOptions.cover`. */
  artwork(): Promise<CoverArt>;
  /** Stops drawing the book, once something else stands in its place. */
  release(): void;
}

export interface ShelfEventMap {
  /** `anchor` is a point just above the book, in world space, where a caption might stand. */
  hover: { book: ShelfBook | null; anchor: Vector3 };
  take: { book: ShelfBook };
  putback: { book: ShelfBook };
}

/** How far a book is eased out under the pointer, cm. */
const EASE = 1.1;
const UP = new Vector3(0, 1, 0);
const turn = new Quaternion();
const HOVER_RATE = 11;
/** A movement that nobody is to see, s. */
const BLINK = 0.001;
const SETTLE_RATE = 6;
/** Books that lean further than this lie flat, in a stack. */
const LYING = 0.6;

interface Entry {
  volume: Volume;
  placement: BookPlacement;
  bookcase: BookcasePlacement;
  /** Unit vector out of its bookcase. */
  out: Vector3;
  motion: Motion | null;
  time: number;
  state: 'shelved' | 'taken' | 'leaving';
  /** Share of the way out under the pointer. */
  ease: Spring;
  /** Lean into the gap left by a neighbour, radians. */
  lean: Spring;
  onArrival: (() => void) | null;
  /** Where the hand is that has it, or had it last. */
  held: Pose | null;
  taken: TakenBook | null;
}

interface Ladder {
  run: Run;
  /** Distance along the run from its middle. */
  x: Spring;
  meshes: InstancedMesh[];
  index: number;
}

/**
 * A library in three dimensions: bookcases, books, the room and its light. Belongs in any scene; its frame
 * is that of `LibraryArrangement`, in centimetres.
 */
export class ShelfScene extends EventDispatcher<ShelfEventMap> {
  readonly object = new Group();
  /** Resolves once wood and typefaces have loaded and every spine is lettered. Needs `update` to be called. */
  readonly ready: Promise<void>;
  /** @internal */
  runs: Run[] = [];
  /** @internal */
  plan!: Plan;
  /** Movements become short glides, and the air is still. Follows the system preference. */
  reducedMotion: boolean;

  private current: ShelfArrangement;
  private readonly quality;
  private readonly plain: boolean;
  private readonly wardrobe: Wardrobe;
  private volumes: Volumes;
  private readonly entries = new Map<string, Entry>();
  /** Entries that have something to animate. */
  private readonly active = new Set<Entry>();

  private readonly walnut: Walnut;
  private readonly trimWood = new Walnut();
  private readonly brass = brass();
  private readonly setting: Setting;
  private readonly labels = new Labels(caseLabels());
  private readonly groups = new Labels(shelfLabels());
  private readonly lights: Lights;
  private readonly atmosphere: Atmosphere | null;
  private reflections: WebGLRenderTarget | null = null;
  /** The specification and floor plan that the furniture was built for. */
  private furnished = '';
  private furniture: Mesh[] = [];
  /** What changes with the books: stands and the names of groups. */
  private fittings: InstancedMesh[] = [];
  private ladders: Ladder[] = [];

  private readonly dusk: Spring;
  private hovered: Entry | null = null;
  private time = 0;
  private onLettered: (() => void) | null = null;
  private loaded = false;
  private readonly lookedAt = new Vector3(0, 100, 24);
  private readonly lookedNormal = new Vector3(0, 0, 1);
  private lookedRadius = 0;
  private readonly preference =
    typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');

  constructor(options: ShelfSceneOptions) {
    super();
    const { arrangement, books } = options;
    this.current = arrangement;
    this.plain = options.setting === 'plain';
    this.quality = QUALITY[options.quality ?? 'medium'];
    this.reducedMotion = this.preference?.matches ?? false;
    this.preference?.addEventListener('change', this.onPreference);

    this.wardrobe = new Wardrobe(options.artwork, {
      ...(options.renewCover && { cover: options.renewCover }),
      ...(options.renewIcon && { icon: options.renewIcon }),
      pictureSize: this.quality.pictureSize,
      pixelsPerCm: this.quality.coverPixelsPerCm,
    });
    this.volumes = this.createVolumes(books.length);
    this.walnut = new Walnut(arrangement.spec);
    this.setting = new Setting(this.plain ? 'plain' : 'room');
    this.lights = new Lights({
      shadowMap: this.quality.shadowMapHeight / (this.plain ? 2 : 1),
      pattern: this.quality.patternSize,
    });
    const { motes, hazeSteps } = this.quality;
    this.atmosphere = this.plain ? null : new Atmosphere(motes, hazeSteps, this.lights);
    this.dusk = new Spring(options.mood === 'evening' ? 1 : 0);
    this.lights.setDusk(this.dusk.value);

    this.object.add(this.setting, this.lights, this.volumes);
    if (this.atmosphere) this.object.add(this.atmosphere);
    this.furnish();
    this.stock(books, false);

    const lettered = new Promise<void>((resolve) => (this.onLettered = resolve));
    const assets = Promise.all([this.walnut.load(), this.setting.load(), this.wardrobe.ready]).then(
      () => {
        this.trimWood.match(this.walnut);
        this.loaded = true;
      },
    );
    this.ready = Promise.all([assets, lettered]).then(() => undefined);
  }

  get arrangement(): ShelfArrangement {
    return this.current;
  }

  /** What is drawn and stored, for tuning. */
  get statistics() {
    const { size: books, inView, textureBytes } = this.volumes;
    return { books, ...inView, textureBytes };
  }

  /** Surroundings as the books see them. A `BookObject` in the same light should use this environment. */
  get environment() {
    return this.reflections?.texture ?? null;
  }

  get environmentIntensity(): number {
    return this.lights.environmentIntensity;
  }

  get mood(): Mood {
    return this.dusk.goal > 0.5 ? 'evening' : 'afternoon';
  }

  setMood(mood: Mood, options: { immediate?: boolean } = {}): void {
    this.dusk.goal = mood === 'evening' ? 1 : 0;
    if (!options.immediate && !this.reducedMotion) return;
    this.dusk.snap();
    this.lights.setDusk(this.dusk.value);
    this.relight();
  }

  /** Moves to another arrangement, of the same books or others. Books slide to their new places. */
  setArrangement(arrangement: ShelfArrangement, books: readonly ShelfBook[]): void {
    this.current = arrangement;
    this.hover(null);
    // Books on their way out keep their places until they are gone.
    const needed = this.entries.size + books.filter(({ id }) => !this.entries.has(id)).length;
    if (needed > this.volumes.capacity) this.enlarge(needed);
    this.volumes.reserveCovers(countFacing(arrangement));
    this.furnish();
    this.stock(books, true);
  }

  book(bookId: string): ShelfBook | undefined {
    return this.entries.get(bookId)?.volume.book;
  }

  placement(bookId: string): BookPlacement | undefined {
    return this.entries.get(bookId)?.placement;
  }

  /** The book under a ray, or null. A pamphlet is thin, so a near miss counts where nothing else is hit. */
  pick(raycaster: Raycaster): string | null {
    return this.nearest(raycaster, 0) ?? this.nearest(raycaster, 0.5);
  }

  private nearest(raycaster: Raycaster, margin: number): string | null {
    const ray = raycaster.ray.clone().applyMatrix4(this.object.matrixWorld.clone().invert());
    let nearest = this.obstacle(ray.origin, ray.direction);
    let found: string | null = null;
    const turn = new Quaternion();
    const origin = new Vector3();
    const direction = new Vector3();
    for (const { volume, state } of this.entries.values()) {
      if (!volume.visible || state === 'leaving') continue;
      const { size } = volume;
      origin.copy(ray.origin).sub(volume.pose.position);
      // A cheap test first: how far the ray passes from the foot of the book.
      const along = origin.dot(ray.direction);
      if (origin.lengthSq() - along * along > (size.height + size.width) ** 2) continue;
      turn.copy(volume.pose.quaternion).invert();
      origin.applyQuaternion(turn);
      direction.copy(ray.direction).applyQuaternion(turn);
      const t = enterBox(
        origin,
        direction,
        [-size.thickness / 2 - margin, 0, -size.width / 2],
        [size.thickness / 2 + margin, size.height, size.width / 2],
      );
      if (t < nearest) [nearest, found] = [t, volume.book.id];
    }
    return found;
  }

  /** The bookcase under a ray, or null. */
  pickBookcase(raycaster: Raycaster): number | null {
    const ray = raycaster.ray.clone().applyMatrix4(this.object.matrixWorld.clone().invert());
    let nearest = Infinity;
    let found: number | null = null;
    this.eachCase(ray.origin, ray.direction, (t, _, index) => {
      if (t < nearest) [nearest, found] = [t, index];
    });
    return found;
  }

  /** @internal Free floor in front of a run, cm. */
  clearance(run: Run): number {
    const { depth } = measure(this.current.spec);
    let clear = Infinity;
    for (const place of this.current.bookcases) {
      if (!run.cases.includes(place.index)) continue;
      const out = outward(place);
      const from = new Vector3(place.x, 30, place.z).addScaledVector(out, depth + 1);
      this.eachCase(from, out, (t) => (clear = Math.min(clear, t)));
    }
    return clear - 12;
  }

  /** Eases a book out a little, and lets the last one back. */
  hover(bookId: string | null): void {
    let entry = bookId === null ? null : (this.entries.get(bookId) ?? null);
    if (entry && (entry.state !== 'shelved' || entry.motion)) entry = null;
    if (entry === this.hovered) return;
    if (this.hovered) {
      this.hovered.ease.goal = 0;
      this.active.add(this.hovered);
    }
    this.hovered = entry;
    if (entry) {
      entry.ease.goal = 1;
      this.active.add(entry);
    }
    // Its cover is painted now, so as to be there if the book is taken.
    this.volumes.want(entry?.volume ?? this.heldVolume());
    this.dispatchEvent({
      type: 'hover',
      book: entry?.volume.book ?? null,
      anchor: this.anchor(entry),
    });
  }

  /**
   * Takes a book from the shelf and turns its cover to the reader.
   *
   * @param to where to hold it, in world space and a standing book's axes (see `Pose`); by default in
   *   front of its shelf
   * @param immediate it is there in the next frame
   */
  take(bookId: string, options: { to?: Pose; immediate?: boolean } = {}): TakenBook {
    const entry = this.entries.get(bookId);
    if (!entry) throw new Error(`No book "${bookId}" on the shelf`);
    if (entry.taken) return entry.taken;
    if (this.hovered === entry) {
      this.hovered = null;
      this.dispatchEvent({ type: 'hover', book: null, anchor: new Vector3() });
    }
    const { volume, placement, bookcase, out } = entry;
    const { book, size } = volume;
    this.volumes.want(volume);

    const held = options.to ? this.toLocal(options.to) : this.presentation(entry);
    const upright = standsUpright(placement);
    const onShelf = entry.state === 'shelved' && !entry.motion;
    const motion =
      options.immediate || this.reducedMotion || !onShelf
        ? gliding(copyPose(volume.pose, pose()), held, options.immediate ? BLINK : 0.35, [
            volume.shelter,
            0,
          ])
        : taking({
            size,
            rest: restPose(placement, bookcase, pose(), entry.lean.value),
            held,
            out,
            headroom: volume.clearance,
            upright,
            eased: entry.ease.value * EASE,
          });
    entry.ease.snap(0);
    entry.state = 'taken';
    entry.held = held;
    const settled = this.play(entry, motion);
    const { binding, palette } = this.wardrobe.look(book, size);
    entry.taken = {
      book,
      size,
      position: new Vector3(),
      quaternion: new Quaternion(),
      binding,
      palette,
      settled,
      artwork: () => this.wardrobe.compose(book, size),
      release: () => {
        volume.visible = false;
        this.volumes.place(volume);
        this.volumes.want(null);
      },
    };
    this.report(entry);
    if (upright) this.relax(entry, true);
    this.dispatchEvent({ type: 'take', book });
    return entry.taken;
  }

  /**
   * Returns a book to its place.
   *
   * @param from where it is now, if no longer where it was taken to; axes as those of `TakenBook`
   */
  async putBack(bookId: string, options: { from?: Pose } = {}): Promise<void> {
    const entry = this.entries.get(bookId);
    if (!entry?.taken) return;
    const { volume, placement, bookcase, out } = entry;
    const { book, size } = volume;
    if (options.from) copyPose(this.toLocal(fromReader(options.from, size)), volume.pose);
    volume.visible = true;
    this.volumes.want(volume);
    const held = copyPose(volume.pose, pose());
    const rest = restPose(placement, bookcase, pose());
    const upright = standsUpright(placement);
    const headroom = volume.clearance;
    const motion = this.reducedMotion
      ? gliding(held, rest, 0.35, [0, 1])
      : reversed(taking({ size, rest, held, out, headroom, upright, eased: 0 }), 1.35);
    entry.taken = null;
    entry.held = held;
    if (upright) this.relax(entry, false);
    await this.play(entry, motion);
    if (entry.taken) return;
    entry.state = 'shelved';
    entry.held = null;
    this.volumes.want(this.hovered?.volume ?? null);
    this.dispatchEvent({ type: 'putback', book });
  }

  /**
   * Moves the hand that a book is on its way to, or that it has just left; a book that is in it goes along.
   *
   * @param to in world space and a standing book's axes
   */
  carry(bookId: string, to: Pose): void {
    const entry = this.entries.get(bookId);
    if (!entry?.held) return;
    copyPose(this.toLocal(to), entry.held);
    if (entry.state !== 'taken' || entry.motion) return;
    copyPose(entry.held, entry.volume.pose);
    this.volumes.place(entry.volume);
    this.report(entry);
  }

  /** Leaves a book out of the picture, or draws it again, wherever it is and whatever it is doing. */
  show(bookId: string, visible: boolean): void {
    const volume = this.entries.get(bookId)?.volume;
    if (volume) this.volumes.setVisible(volume, visible);
  }

  /** Where a book stands, or how it is held, in world space and a standing book's axes. */
  poseOf(bookId: string): Pose | undefined {
    const entry = this.entries.get(bookId);
    return entry && this.toWorld(entry.volume.pose);
  }

  /**
   * Advances movements by `dt` seconds and makes textures and shadows ready for the view. Call before
   * rendering. Returns true if anything has changed since the last frame.
   */
  update(dt: number, { renderer, camera }: ShelfView): boolean {
    const step = Math.min(dt, 0.1);
    this.time += step;
    let changed = this.animate(step);

    if (!this.reflections) {
      this.reflections = bakeReflections(renderer);
      for (const material of this.materials()) {
        material.envMap = this.reflections.texture;
        material.needsUpdate = true;
      }
      this.relight();
      changed = true;
    }
    if (this.dusk.value !== this.dusk.goal) {
      this.dusk.step(step, 1.9);
      if (Math.abs(this.dusk.value - this.dusk.goal) < 0.002) this.dusk.snap();
      this.lights.setDusk(this.dusk.value);
      this.relight();
      changed = true;
    }

    this.object.updateMatrixWorld();
    this.look(camera);
    if (this.rollLadders(step)) changed = true;
    const { disturbed } = this.volumes;
    if (this.volumes.shadowsChanged) this.lights.refresh();
    else if (!disturbed.isEmpty())
      this.lights.refresh(disturbed.applyMatrix4(this.object.matrixWorld));
    this.volumes.shadowsChanged = false;
    disturbed.makeEmpty();
    if (this.lights.follow(this.lookedAt, this.lookedNormal, this.lookedRadius, step))
      changed = true;
    const height = renderer.getDrawingBufferSize(drawingBuffer).y;
    if (this.loaded) {
      if (this.labels.paint(renderer)) changed = true;
      if (this.groups.paint(renderer)) changed = true;
      if (this.volumes.prepare(renderer, camera, height, step)) changed = true;
      if (this.onLettered && !this.volumes.unlettered) {
        this.onLettered();
        this.onLettered = null;
      }
    }
    const still = this.reducedMotion || !this.atmosphere;
    const time = still ? 0 : this.time;
    this.lights.paint(renderer, time, !still);
    this.atmosphere?.follow(camera, this.lookedAt, this.lookedNormal, this.lights, height, time);
    return changed || !still;
  }

  /** Leaves as much time as possible to others who draw, by painting covers and spines more slowly. */
  set hurried(hurried: boolean) {
    this.volumes.hurried = hurried;
  }

  dispose(): void {
    this.preference?.removeEventListener('change', this.onPreference);
    this.clearFurniture();
    this.volumes.dispose();
    this.setting.dispose();
    this.labels.dispose();
    this.groups.dispose();
    this.lights.dispose();
    this.atmosphere?.dispose();
    this.reflections?.dispose();
    this.walnut.map?.dispose();
    this.walnut.normalMap?.dispose();
    for (const material of [this.walnut, this.trimWood, this.brass]) material.dispose();
    this.object.removeFromParent();
  }

  private readonly onPreference = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
  };

  private createVolumes(books: number): Volumes {
    // Room to grow by a tenth before everything has to be rebuilt.
    const capacity = Math.max(64, Math.ceil(books * 1.1));
    const { nearSpines, nearCovers } = this.quality;
    return new Volumes(this.wardrobe, capacity, countFacing(this.current), {
      spines: Math.min(this.plain ? 64 : 128, nearSpines, capacity),
      covers: Math.min(this.plain ? 12 : 24, nearCovers),
    });
  }

  private enlarge(books: number): void {
    const old = this.volumes;
    this.volumes = this.createVolumes(books);
    for (const entry of this.entries.values()) {
      const { book, size, pose: at, shelter, clearance, visible, facing } = entry.volume;
      entry.volume = this.volumes.insert(book, size, at);
      Object.assign(entry.volume, { shelter, clearance, visible });
      this.volumes.setFacing(entry.volume, facing);
      this.volumes.place(entry.volume);
    }
    this.object.remove(old);
    old.dispose();
    this.object.add(this.volumes);
    this.volumes.material.envMap = this.reflections?.texture ?? null;
    this.relight();
  }

  private materials(): MeshStandardMaterial[] {
    return [
      this.volumes.material,
      this.walnut,
      this.trimWood,
      this.brass,
      this.labels.material,
      this.groups.material,
      ...this.setting.materials,
    ];
  }

  private relight(): void {
    const intensity = this.lights.environmentIntensity;
    for (const material of this.materials()) material.envMapIntensity = intensity;
  }

  /** Puts every book where the arrangement has it. */
  private stock(books: readonly ShelfBook[], animate: boolean): void {
    const byId = new Map(books.map((book) => [book.id, book]));
    const cases = new Map(this.current.bookcases.map((place) => [place.index, place]));
    const { floors } = measure(this.current.spec);
    const gliders = animate && !this.reducedMotion;
    const staying = new Set<string>();

    for (const placement of this.current.books) {
      const book = byId.get(placement.bookId);
      const bookcase = cases.get(placement.bookcase);
      if (!book || !bookcase) continue;
      staying.add(book.id);
      const { size, shelf } = placement;
      const faceOut = placement.display === 'cover';
      const tall = Math.abs(placement.lean) > LYING ? size.thickness / 2 : size.height;
      const free = this.current.spec.shelfHeights[shelf]! - (placement.y - floors[shelf]!) - tall;
      const clearance = Math.max(0.5, free - (faceOut ? LEDGE : 0));
      const known = this.entries.get(book.id);
      if (known) {
        this.rehouse(known, book, placement, bookcase, clearance, gliders);
        continue;
      }
      const rest = restPose(placement, bookcase, pose());
      const volume = this.volumes.insert(book, size, rest);
      volume.clearance = clearance;
      this.volumes.setFacing(volume, faceOut);
      this.volumes.place(volume);
      const out = outward(bookcase);
      const entry: Entry = {
        volume,
        placement,
        bookcase,
        out,
        motion: null,
        time: 0,
        state: 'shelved',
        ease: new Spring(0),
        lean: new Spring(0),
        onArrival: null,
        taken: null,
        held: null,
      };
      this.entries.set(book.id, entry);
      if (!gliders) continue;
      // New books are pushed in from the room.
      const from = copyPose(rest, pose());
      from.position.addScaledVector(out, 60);
      from.position.y += 6;
      const delay = 0.5 + 0.6 * scatter(volume.slot);
      void this.play(entry, moving(from, rest, { out, back: out }, 24, delay, 1.1));
    }

    for (const [id, entry] of this.entries) {
      if (staying.has(id) || entry.state === 'leaving') continue;
      if (!gliders) {
        this.discard(id);
        continue;
      }
      entry.state = 'leaving';
      const away = copyPose(entry.volume.pose, pose());
      away.position.addScaledVector(entry.out, 90);
      away.position.y -= 10;
      void this.play(entry, gliding(entry.volume.pose, away, 0.7, [1, 0])).then(() => {
        if (entry.state === 'leaving') this.discard(id);
      });
    }
  }

  private rehouse(
    entry: Entry,
    book: ShelfBook,
    placement: BookPlacement,
    bookcase: BookcasePlacement,
    clearance: number,
    animate: boolean,
  ): void {
    const { volume, out: before } = entry;
    const from = copyPose(volume.pose, pose());
    const altered = !sameBook(volume.book, book) || !sameSize(volume.size, placement.size);
    volume.book = book;
    volume.size = placement.size;
    volume.clearance = clearance;
    if (altered) {
      this.wardrobe.forget(book.id);
      this.volumes.redress(volume);
    }
    this.volumes.setFacing(volume, placement.display === 'cover');
    const out = outward(bookcase);
    Object.assign(entry, { placement, bookcase, out });
    entry.lean.snap(0);
    if (entry.state === 'taken') return;
    entry.state = 'shelved';

    const rest = restPose(placement, bookcase, pose());
    const distance = from.position.distanceTo(rest.position);
    const turned = from.quaternion.angleTo(rest.quaternion);
    if (distance < 0.05 && turned < 0.01 && !entry.motion) return;
    if (!animate) {
      entry.motion = null;
      this.settle(entry);
      return;
    }
    const chance = scatter(volume.slot);
    if (distance < 12 && turned < 0.4) {
      void this.play(entry, gliding(from, rest, 0.7 + chance * 0.3, [1, 1]));
      return;
    }
    const reach = placement.size.width + 6 + 34 * chance;
    const delay = 0.45 * scatter(volume.slot + 7);
    const seconds = 1.25 + Math.min(0.7, distance / 1500);
    void this.play(entry, moving(from, rest, { out: before, back: out }, reach, delay, seconds));
  }

  private discard(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    this.active.delete(entry);
    if (this.hovered === entry) this.hovered = null;
    this.volumes.withdraw(entry.volume);
    this.wardrobe.forget(id);
  }

  private play(entry: Entry, motion: Motion): Promise<void> {
    entry.onArrival?.();
    entry.motion = motion;
    entry.time = 0;
    this.active.add(entry);
    return new Promise((resolve) => (entry.onArrival = resolve));
  }

  private animate(dt: number): boolean {
    if (!this.active.size) return false;
    for (const entry of this.active) {
      const { volume, motion, ease, lean } = entry;
      if (motion) {
        entry.time += dt;
        volume.shelter = motion.sample(Math.min(entry.time, motion.duration), volume.pose);
        this.volumes.place(volume);
        this.report(entry);
        if (entry.time < motion.duration) continue;
        entry.motion = null;
        const arrived = entry.onArrival;
        entry.onArrival = null;
        arrived?.();
        entry.time = 0;
        // In the hand it goes on moving, if only just.
        if (entry.state === 'taken' && !this.reducedMotion) continue;
      } else if (entry.state === 'taken' && volume.visible && !this.reducedMotion) {
        entry.time += dt;
        this.float(entry);
        continue;
      } else if (entry.state === 'shelved') {
        ease.step(dt, ease.goal ? HOVER_RATE : SETTLE_RATE);
        lean.step(dt, 5);
        const arrived =
          Math.abs(ease.value - ease.goal) < 0.002 && Math.abs(lean.value - lean.goal) < 0.0002;
        if (arrived) {
          ease.snap();
          lean.snap();
        }
        this.settle(entry);
        if (!arrived) continue;
      }
      if (!entry.motion) this.active.delete(entry);
    }
    return true;
  }

  /** A hand is never quite still. */
  private float(entry: Entry): void {
    const { volume, held, time, out } = entry;
    if (!held) return;
    const share = Math.min(1, time / 1.5);
    copyPose(held, volume.pose);
    volume.pose.position.addScaledVector(UP, share * 0.3 * Math.sin(1.5 * time));
    volume.pose.position.addScaledVector(out, share * 0.25 * Math.sin(1.1 * time));
    turn.setFromAxisAngle(UP, share * 0.035 * Math.sin(0.9 * time));
    volume.pose.quaternion.premultiply(turn);
    this.volumes.place(volume);
    this.report(entry);
  }

  /** Puts a shelved book exactly in its place, allowing for the pointer and for a missing neighbour. */
  private settle({ volume, placement, bookcase, out, ease, lean }: Entry): void {
    restPose(placement, bookcase, volume.pose, lean.value);
    volume.pose.position.addScaledVector(out, ease.value * EASE);
    volume.shelter = 1 - 0.12 * ease.value;
    this.volumes.place(volume);
  }

  /** Lets the books on either side slump a little into the gap, or stands them up again. */
  private relax(entry: Entry, gone: boolean): void {
    const { placement } = entry;
    const half = placement.size.thickness / 2;
    for (const other of this.entries.values()) {
      const there = other.placement;
      if (other === entry || other.state !== 'shelved' || other.motion) continue;
      if (there.bookcase !== placement.bookcase || there.shelf !== placement.shelf) continue;
      if (there.display !== 'spine' || there.lean) continue;
      const apart = there.x - placement.x;
      const gap = Math.abs(apart) - half - there.size.thickness / 2;
      if (gap > 0.6) continue;
      // A thick book stands by itself; a thin one is loose.
      const slack = Math.max(0, 1 - there.size.thickness / 6);
      const angle = 0.3 * slack * Math.atan2(placement.size.thickness, there.size.height);
      other.lean.goal = gone ? -Math.sign(apart) * angle : 0;
      this.active.add(other);
    }
  }

  private heldVolume(): Volume | null {
    for (const { taken, volume } of this.entries.values()) {
      if (taken && volume.visible) return volume;
    }
    return null;
  }

  private presentation({ placement, bookcase, out, volume }: Entry): Pose {
    const facing = { ...placement, display: 'cover', lean: 0, recline: 0 } as const;
    const held = restPose(facing, bookcase, pose());
    held.position.addScaledVector(out, this.current.spec.shelfDepth - placement.z + 30);
    held.position.y = Math.max(20, volume.pose.position.y);
    return held;
  }

  private report({ taken, volume }: Entry): void {
    if (!taken) return;
    const { position, quaternion } = toReader(this.toWorld(volume.pose), volume.size);
    taken.position.copy(position);
    taken.quaternion.copy(quaternion);
  }

  private toWorld(local: Pose): Pose {
    const turn = this.object.getWorldQuaternion(new Quaternion());
    return {
      position: this.object.localToWorld(local.position.clone()),
      quaternion: turn.multiply(local.quaternion),
    };
  }

  private toLocal(world: Pose): Pose {
    const turn = this.object.getWorldQuaternion(new Quaternion()).invert();
    return {
      position: this.object.worldToLocal(world.position.clone()),
      quaternion: turn.multiply(world.quaternion),
    };
  }

  private anchor(entry: Entry | null): Vector3 {
    if (!entry) return new Vector3();
    const { pose: at, size } = entry.volume;
    const point = new Vector3(0, size.height + 0.8, size.width / 2);
    return this.object.localToWorld(point.applyQuaternion(at.quaternion).add(at.position));
  }

  /** Bookcases, their trim, labels and stands. */
  private furnish(): void {
    const { spec, bookcases } = this.current;
    const plan = JSON.stringify([spec, bookcases]);
    this.clearFittings();
    if (plan !== this.furnished) {
      this.furnished = plan;
      this.runs = findRuns(this.current);
      this.clearFurniture();
      this.build();
    }
    this.placeStands();
    this.nameGroups();
    this.volumes.shadowsChanged = true;
  }

  private build(): void {
    const { spec, bookcases } = this.current;
    const { width, carcase, depth } = measure(spec);
    this.walnut.fit(spec);
    const plan = (this.plan = planOf(this.current, this.runs));
    this.setting.build(plan, this.runs);
    this.lights.fit(
      plan,
      depth,
      { first: (bookcases[0]?.x ?? 0) + (bookcases.length > 2 ? width : 0), pitch: width + 1 },
      this.runs.length > 1,
    );

    const carcases = new InstancedMesh(carcaseGeometry(spec), this.walnut, bookcases.length);
    bookcases.forEach((place, i) => carcases.setMatrixAt(i, caseMatrix(place)));
    this.furniture.push(carcases);

    const wood = new Joiner();
    const metal = new Joiner();
    // The rail for the ladder runs before the top board, clear of the books below.
    const rail = { y: carcase - 1.1, z: depth + 4.6 };
    const climbed = this.plain ? [] : this.runs.filter((run) => run.cases.length >= 3);
    for (const run of this.runs) {
      wood.frame.copy(runMatrix(run));
      metal.frame.copy(wood.frame);
      trim(wood, spec, run.width, run.cases.length);
      if (!climbed.includes(run)) continue;
      metal.rod([-run.width / 2, rail.y, rail.z], [run.width / 2, rail.y, rail.z], 0.95, 12);
      const brackets = run.cases.length;
      for (let i = 0; i <= brackets; i++) {
        const x = (i / brackets - 0.5) * (run.width - 2.4);
        metal.rod([x, rail.y, depth - 0.5], [x, rail.y, rail.z], 0.6, 8);
        metal.rod([x, rail.y, depth - 0.5], [x, rail.y, depth + 0.2], 1.5, 14);
      }
    }
    this.furniture.push(new Mesh(wood.build(), this.trimWood));

    if (climbed.length) {
      const ladder = ladderGeometry(rail.y);
      const meshes = [
        new InstancedMesh(ladder.wood, this.trimWood, climbed.length),
        new InstancedMesh(ladder.brass, this.brass, climbed.length),
      ];
      this.furniture.push(new Mesh(metal.build(), this.brass), ...meshes);
      this.ladders = climbed.map((run, index) => {
        // Out of the way of the first view.
        const x = run.width / 2 - width * (run.cases.length > 3 ? 1 : 0.5) - 1;
        return { run, index, meshes, x: new Spring(x) };
      });
      for (const each of this.ladders) this.placeLadder(each);
    }

    const labelled = bookcases.filter((place) => place.label);
    if (labelled.length) {
      const holders = new InstancedMesh(labelHolder(), this.brass, labelled.length);
      const cards = this.labels.build(labelled.map((place) => place.label!));
      const onFrieze = new Matrix4().makeTranslation(0, carcase + 3.9, depth - 0.1);
      labelled.forEach((place, i) => {
        const at = caseMatrix(place).multiply(onFrieze);
        holders.setMatrixAt(i, at);
        cards.setMatrixAt(i, at);
      });
      this.furniture.push(holders, cards);
    }
    for (const mesh of this.furniture) {
      mesh.castShadow = mesh.receiveShadow = true;
      if (mesh instanceof InstancedMesh) mesh.computeBoundingSphere();
      this.object.add(mesh);
    }
  }

  private placeStands(): void {
    const facing = this.current.books.filter((placement) => placement.display === 'cover');
    if (!facing.length) return;
    const cases = new Map(this.current.bookcases.map((place) => [place.index, place]));
    const stands = new InstancedMesh(standGeometry(), this.brass, facing.length);
    const at = pose();
    const scale = new Vector3();
    const back = new Vector3();
    const matrix = new Matrix4();
    facing.forEach((placement, i) => {
      const { width, height, thickness } = placement.size;
      restPose(placement, cases.get(placement.bookcase)!, at);
      // From a standing book's axes, +x out of the front cover, to the easel's, +z.
      at.quaternion.multiply(QUARTER);
      at.position.add(back.set(0, 0, -thickness / 2).applyQuaternion(at.quaternion));
      scale.set(width / STAND.width, height / STAND.height, thickness / STAND.thickness);
      stands.setMatrixAt(i, matrix.compose(at.position, at.quaternion, scale));
    });
    stands.castShadow = stands.receiveShadow = true;
    stands.computeBoundingSphere();
    this.fittings.push(stands);
    this.object.add(stands);
  }

  /** Letters the front edge of a shelf where a group of books begins above it. */
  private nameGroups(): void {
    const { shelfLabels, spec, bookcases } = this.current;
    if (!shelfLabels?.length) return;
    const cases = new Map(bookcases.map((place) => [place.index, place]));
    const { floors } = measure(spec);
    const key = ({ bookcase, shelf }: { bookcase: number; shelf: number }) =>
      `${bookcase}/${shelf}`;
    // Where groups are short, a name gives way to the next.
    const shown = shelfLabels.filter((label, i) => {
      const next = shelfLabels[i + 1];
      const end = next && key(next) === key(label) ? next.x : spec.shelfWidth / 2;
      return cases.has(label.bookcase) && end - label.x > label.text.length * 0.8;
    });
    if (!shown.length) return;
    const names = this.groups.build(shown.map(({ text }) => text));
    shown.forEach(({ bookcase, shelf, x }, i) => {
      const { width } = (names.geometry as PlaneGeometry).parameters;
      const at = new Matrix4().makeTranslation(
        Math.max(x, -spec.shelfWidth / 2 + 0.6) + width / 2,
        floors[shelf]! - spec.board / 2,
        spec.shelfDepth - 0.09,
      );
      names.setMatrixAt(i, caseMatrix(cases.get(bookcase)!).multiply(at));
    });
    names.receiveShadow = true;
    names.computeBoundingSphere();
    this.fittings.push(names);
    this.object.add(names);
  }

  private clearFittings(): void {
    for (const mesh of this.fittings) {
      mesh.geometry.dispose();
      mesh.removeFromParent();
      mesh.dispose();
    }
    this.fittings = [];
  }

  private clearFurniture(): void {
    this.clearFittings();
    for (const mesh of this.furniture) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      if (mesh instanceof InstancedMesh) mesh.dispose();
    }
    this.furniture = [];
    this.ladders = [];
  }

  private placeLadder({ run, x, meshes, index }: Ladder): void {
    const depth = this.current.spec.shelfDepth + 6.2;
    const matrix = runMatrix(run).multiply(new Matrix4().makeTranslation(x.value, 0, depth));
    for (const mesh of meshes) {
      mesh.setMatrixAt(index, matrix);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  /** Rolls a ladder aside when the reader comes to the shelves behind it. */
  private rollLadders(dt: number): boolean {
    let moved = false;
    for (const ladder of this.ladders) {
      const { run, x } = ladder;
      const [cos, sin] = [Math.cos(run.rotation), Math.sin(run.rotation)];
      const along = (this.lookedAt.x - run.x) * cos - (this.lookedAt.z - run.z) * sin;
      const facing = this.lookedNormal.x * sin + this.lookedNormal.z * cos > 0.9;
      const room = run.width / 2 - 26;
      const clear = Math.min(this.lookedRadius * 0.9 + 30, 125);
      if (facing && this.lookedRadius < 190 && Math.abs(along - x.goal) < clear) {
        const side = x.goal >= along ? 1 : -1;
        const preferred = along + side * (clear + 12);
        const goal = Math.abs(preferred) <= room ? preferred : along - side * (clear + 12);
        x.goal = MathUtils.clamp(goal, -room, room);
      }
      if (Math.abs(x.value - x.goal) < 0.05) continue;
      if (this.reducedMotion) x.snap();
      else x.step(dt, 2);
      this.placeLadder(ladder);
      this.volumes.shadowsChanged = true;
      moved = true;
    }
    return moved;
  }

  /** Finds what the camera is looking at, to put the light there. */
  private look(camera: PerspectiveCamera): void {
    camera.updateMatrixWorld();
    const origin = this.object.worldToLocal(
      new Vector3().setFromMatrixPosition(camera.matrixWorld),
    );
    const direction = new Vector3(0, 0, -1)
      .transformDirection(camera.matrixWorld)
      .transformDirection(this.object.matrixWorld.clone().invert());
    let nearest = direction.y < -0.02 ? -origin.y / direction.y : 600;
    const { height, depth } = measure(this.current.spec);
    for (const run of this.runs) {
      // Whole runs, so as not to look between two bookcases.
      const matrix = runMatrix(run);
      const inverse = matrix.clone().invert();
      const half = run.width / 2;
      const t = enterBox(
        origin.clone().applyMatrix4(inverse),
        direction.clone().transformDirection(inverse),
        [-half, 0, 0],
        [half, height, depth],
      );
      if (t >= nearest) continue;
      nearest = t;
      this.lookedNormal.set(0, 0, 1).transformDirection(matrix);
    }
    this.lookedAt.copy(origin).addScaledVector(direction, Math.min(nearest, 1500));
    const spread = Math.tan(MathUtils.degToRad(camera.fov / 2));
    this.lookedRadius = 1.12 * nearest * spread * Math.max(1, camera.aspect);
  }

  /** Where a ray comes up against the back or side of a bookcase. */
  private obstacle(origin: Vector3, direction: Vector3): number {
    let limit = Infinity;
    this.eachCase(origin, direction, (t, normal) => {
      if (direction.dot(normal) > 0) limit = Math.min(limit, t);
    });
    return limit;
  }

  private eachCase(
    origin: Vector3,
    direction: Vector3,
    visit: (t: number, normal: Vector3, index: number) => void,
  ): void {
    const { width, height, depth } = measure(this.current.spec);
    const from = new Vector3();
    const way = new Vector3();
    for (const place of this.current.bookcases) {
      const inverse = caseMatrix(place).invert();
      from.copy(origin).applyMatrix4(inverse);
      way.copy(direction).transformDirection(inverse);
      const t = enterBox(from, way, [-width / 2, 0, 0], [width / 2, height, depth]);
      if (t < Infinity) visit(t, outward(place), place.index);
    }
  }
}

const QUARTER = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
const drawingBuffer = new Vector2();

/** Spreads consecutive numbers evenly over 0..1. */
const scatter = (n: number): number => (n * 0.6180339887) % 1;

const caseMatrix = (place: BookcasePlacement): Matrix4 =>
  new Matrix4().makeRotationY(place.rotation).setPosition(place.x, 0, place.z);

const runMatrix = (run: Run): Matrix4 =>
  new Matrix4().makeRotationY(run.rotation).setPosition(run.x, 0, run.z);

const standsUpright = ({ display, lean }: BookPlacement): boolean =>
  display === 'spine' && Math.abs(lean) < LYING;

const countFacing = (arrangement: LibraryArrangement): number =>
  arrangement.books.reduce((sum, { display }) => sum + (display === 'cover' ? 1 : 0), 0);

const sameSize = (a: BookSize, b: BookSize): boolean =>
  a.width === b.width && a.height === b.height && a.thickness === b.thickness;

const sameBook = (a: ShelfBook, b: ShelfBook): boolean =>
  a === b ||
  (a.title === b.title &&
    a.author === b.author &&
    a.year === b.year &&
    a.color === b.color &&
    a.category === b.category &&
    a.date === b.date &&
    a.pageCount === b.pageCount &&
    a.wordCount === b.wordCount &&
    a.coverUrl === b.coverUrl &&
    JSON.stringify(a.icon) === JSON.stringify(b.icon));

/** Distance along a ray to a box, or Infinity. */
function enterBox(
  origin: Vector3,
  direction: Vector3,
  low: [number, number, number],
  high: [number, number, number],
): number {
  let near = 0;
  let far = Infinity;
  const from = origin.toArray();
  const way = direction.toArray();
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(way[axis]!) < 1e-9) {
      if (from[axis]! < low[axis]! || from[axis]! > high[axis]!) return Infinity;
      continue;
    }
    const a = (low[axis]! - from[axis]!) / way[axis]!;
    const b = (high[axis]! - from[axis]!) / way[axis]!;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far ? near : Infinity;
}
