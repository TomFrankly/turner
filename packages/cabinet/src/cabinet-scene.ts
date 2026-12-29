import type { BookSize, ShelfBook } from '@turner/core';
import { type CoverImage, loadCoverImage, loadFonts } from '@turner/cover';
import { type DrawerPlan, type Filing, UNFILED_DRAWER } from '@turner/library';
import { type Quality, QUALITY, Spring } from '@turner/scene';
import type { Mood, Pose, RenewPicture } from '@turner/shelf';
import {
  Atmosphere,
  bakeReflections,
  brass,
  copyPose,
  fromReader,
  Lights,
  pose,
  Setting,
  Sheet,
  smooth,
  toReader,
  type Walnut,
} from '@turner/shelf/parts';
import {
  Box3,
  Color,
  EventDispatcher,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  type PerspectiveCamera,
  Quaternion,
  type Ray,
  type Raycaster,
  type Texture,
  Vector2,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { manila, manilaShadow } from './card.ts';
import { paintCard, paperMaterial, papers } from './cards.ts';
import { CABINET_FONTS } from './fonts.ts';
import { DrawerContents, type DrawerParts } from './drawer.ts';
import { type Fan, fanOut, type FanPlace } from './fan.ts';
import { arrange, departures, FLIGHT, flightPose, type Party, thumb, tick } from './flight.ts';
import { Fronts } from './fronts.ts';
import { WrittenCard } from './label.ts';
import { CARD, CARD_HEIGHT, carcase, face, follower, hardware, runners, tray } from './joinery.ts';
import {
  CABINET,
  type CabinetPlan,
  FACE,
  faceFoot,
  FOLDER,
  planCabinets,
  type Slot,
  TRAVEL,
  type Viewport,
} from './layout.ts';
import { PLACES } from './leaning.ts';
import { Notebooks } from './notebooks.ts';
import {
  BLANK_NOTE,
  blankNote,
  composeNotebook,
  describe,
  type Note,
  PictureBox,
  sizeOf,
} from './notes.ts';
import { Seats } from './seats.ts';
import { cutBoards, Oak } from './oak.ts';
import { tableTop } from './table.ts';
import { advance, direct, fanPose, handPose } from './reach.ts';
import { Runner } from './runner.ts';
import type {
  CabinetEventMap,
  CabinetSceneOptions,
  CabinetTarget,
  CabinetView,
  FolderView,
  LabelDraft,
  TakenNotebook,
} from './types.ts';
import { distanceOf, fanFrame, tableAt } from './views.ts';

/** Resolution of what is lettered and printed, in pixels a cell or a centimetre, and how many fronts are kept. */
const PRINT: Record<
  Quality,
  { front: { width: number; height: number }; fronts: number; tab: number; card: number }
> = {
  least: { front: { width: 256, height: 364 }, fronts: 24, tab: 20, card: 14 },
  low: { front: { width: 352, height: 500 }, fronts: 26, tab: 24, card: 18 },
  medium: { front: { width: 448, height: 638 }, fronts: 40, tab: 34, card: 26 },
  high: { front: { width: 576, height: 820 }, fronts: 48, tab: 40, card: 30 },
};
/** The cards of all drawers together take no more than this, bytes with mipmaps. */
const CARD_BYTES = 12e6;

/** A drawer is drawn out this far under the pointer, cm. */
const NUDGE = 1.7;
/** Share of the sun that falls on a fan, which the reader stands before: white labels would glare in all of it. */
const SHADE = 0.42;
/** Colour of a folder that is as new as what will be in it. */
const BUFF = '#e2c48d';
/** How much faster notebooks come out while one is waited for. */
const HASTE = 1.5;
/** Share of its way to the fan from which a notebook no longer moves with the drawer. */
const LOOSE = 0.2;
/** Share of its travel at which a drawer is far enough out for notes to rise. */
const ROOM = 0.72;

/** A drawer that is out or on its way. */
interface Pull {
  plan: DrawerPlan;
  index: number;
  runner: Runner;
  contents: DrawerContents;
  /** How much faster than usual its folders open and close. */
  haste: number;
}

/** A folder that is open, or closing. */
interface Spread extends Party {
  pull: Pull;
  folder: number;
  folderId: string;
  open: boolean;
  fan: Fan;
  frame: Pose;
  sheets: Loose[];
  /** Shut at once, with a notebook still in the hand. */
  gone: boolean;
}

/** The hand that a notebook is in, on its way to or coming from. */
interface Hand {
  at: Pose;
  /** 0 in the fan, 1 in the hand. */
  share: number;
  way: 1 | 0 | -1;
  out: boolean;
  arrive: () => void;
  taken: TakenNotebook;
  /** Since it arrived, s. */
  time: number;
}

/** A notebook outside its folder. */
interface Loose {
  note: Note;
  spread: Spread;
  /** Place in the folder. */
  k: number;
  place: FanPlace;
  size: BookSize;
  /** How many leave the folder before it. */
  turn: number;
  /** 0 in the folder, 1 in the fan. */
  risen: number;
  /** Pointed at. */
  wanted: boolean;
  /** 0 in its row, 1 drawn up out of it. */
  drawn: Spring;
  hand: Hand | null;
  visible: boolean;
  /** 0 bare plastic, 1 printed. */
  ink: number;
  pose: Pose;
}

const drawingBuffer = new Vector2();
const UP = new Vector3(0, 1, 0);
const NOTHING = new Float32Array(4);
const turn = new Quaternion();
const v = new Vector3();
const matrix = new Matrix4();
const inFan = pose();
const home = pose();

/**
 * Filing cabinets with what is in them, the room and its light. Belongs in any scene. In its frame, in centimetres,
 * the floor is at y = 0, the wall at z = 0, and drawers open toward +z. Counterpart of `ShelfScene`.
 */
export class CabinetScene extends EventDispatcher<CabinetEventMap> {
  readonly object = new Group();
  /** Resolves once wood, typefaces and labels are there. Needs `update` to be called. */
  readonly ready: Promise<void>;
  /** Movements become short glides, and the air is still. Follows the system preference. */
  reducedMotion: boolean;
  /** Leaves as much time as possible to others who draw, by painting more slowly. */
  hurried = false;
  /**
   * What an open folder is laid on: see `CabinetSceneOptions.desk`. It stands behind the reader who looks at the
   * cabinets, and is moved only when those are arranged anew.
   */
  readonly table = new Group();

  private current!: Filing;
  private readonly seats = new Seats();
  private offers: { notes: boolean; drawers: boolean; names: boolean };
  private view: FolderView;
  private readonly blank = blankNote();
  private readonly ownTable: InstancedMesh | null = null;
  private written: WrittenCard | null = null;
  private draft: LabelDraft | null = null;
  /** The blank drawer that is being given a name, by its number among the blanks. */
  private christened = 0;
  private viewport: Viewport;
  /** @internal */
  plan!: CabinetPlan;
  private readonly notes = new Map<string, Note>();
  private readonly quality: (typeof QUALITY)[Quality];
  private readonly print: (typeof PRINT)[Quality];

  private readonly pictures: PictureBox;
  private readonly fronts: Fronts;
  private readonly renewIcon: RenewPicture | undefined;
  private readonly icons = new Map<string, CoverImage>();
  private readonly abort = new AbortController();

  private readonly oak = new Oak();
  private readonly faceOak = new Oak('faces');
  private readonly trayOak = new Oak('tray');
  private readonly brass = brass();
  private readonly steel = new MeshStandardMaterial({
    color: new Color(0.42, 0.42, 0.41),
    metalness: 1,
    roughness: 0.42,
  });
  private readonly paper = paperMaterial();
  private readonly card = manila();
  private readonly cardShadow = manilaShadow();
  private readonly setting: Setting;
  private readonly lights: Lights;
  private readonly atmosphere: Atmosphere | null;
  private reflections: WebGLRenderTarget | null = null;

  private readonly shapes = { tray: tray(), runners: runners(), follower: follower() };
  private furniture: InstancedMesh[] = [];
  private faces!: InstancedMesh;
  private fittings!: InstancedMesh;
  private labels!: InstancedMesh;
  private labelSheet: Sheet | null = null;
  private unlabelled: number[] = [];

  private pulls: Pull[] = [];
  private readonly spare: DrawerContents[] = [];
  private readonly spreads: Spread[] = [];
  private readonly loose: Notebooks;
  private readonly nudges = new Map<number, Spring>();
  private hovered: CabinetTarget | null = null;
  private opened: string | null = null;

  private readonly dusk: Spring;
  private time = 0;
  private loaded = false;
  private changed = true;
  private onLettered: (() => void) | null = null;
  private readonly stirred = new Box3();
  private readonly focus = new Vector3(0, 60, CABINET.depth);
  private radius = 0;
  private readonly preference =
    typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)');

  constructor(options: CabinetSceneOptions) {
    super();
    const quality = options.quality ?? 'medium';
    const plain = options.setting === 'plain';
    this.offers = {
      notes: options.canMakeNotes ?? false,
      drawers: options.canMakeDrawers ?? false,
      names: options.canRename ?? false,
    };
    this.view = options.folderView ?? 'contents';
    this.quality = QUALITY[quality];
    this.print = PRINT[quality];
    this.viewport = options.viewport ?? { width: 960, height: 600 };
    this.reducedMotion = this.preference?.matches ?? false;
    this.preference?.addEventListener('change', this.onPreference);
    this.renewIcon = options.renewIcon;

    this.pictures = new PictureBox(options.artwork, options.renewIcon);
    this.fronts = new Fronts(this.print.front, this.print.fronts, this.pictures);
    this.loose = new Notebooks(this.fronts.capacity * 3, false);
    this.loose.sheet = this.fronts.texture;
    this.setting = new Setting(plain ? 'plain' : 'room');
    this.lights = new Lights({
      shadowMap: this.quality.shadowMapHeight / (plain ? 2 : 1),
      pattern: this.quality.patternSize,
    });
    const { motes, hazeSteps } = this.quality;
    this.atmosphere = plain ? null : new Atmosphere(motes, hazeSteps, this.lights);
    this.dusk = new Spring(options.mood === 'evening' ? 1 : 0);
    this.lights.setDusk(this.dusk.value);
    this.object.add(this.setting, this.lights, this.loose);
    if (this.atmosphere) this.object.add(this.atmosphere);
    if (options.desk) this.table.add(options.desk);
    else this.table.add((this.ownTable = tableTop(this.oak)));
    this.object.add(this.table);
    this.know(options.books);
    this.file(options.filing);
    this.furnish();

    const lettered = new Promise<void>((resolve) => (this.onLettered = resolve));
    const fonts = loadFonts(CABINET_FONTS);
    const assets = Promise.all([
      this.oak.load(),
      this.setting.load(),
      // Without the typefaces everything is still legible, in whatever there is.
      fonts.catch(() => undefined),
    ]).then(() => {
      for (const wood of [this.faceOak, this.trayOak]) wood.match(this.oak);
      this.loaded = true;
    });
    this.ready = Promise.all([assets, lettered]).then(() => undefined);
  }

  get filing(): Filing {
    return this.current;
  }

  get folderView(): FolderView {
    return this.view;
  }

  set folderView(view: FolderView) {
    if (view === this.view) return;
    this.view = view;
    this.changed = true;
  }

  get canMakeNotes(): boolean {
    return this.offers.notes;
  }

  set canMakeNotes(can: boolean) {
    this.offer({ notes: can });
  }

  get canMakeDrawers(): boolean {
    return this.offers.drawers;
  }

  set canMakeDrawers(can: boolean) {
    this.offer({ drawers: can });
  }

  get canRename(): boolean {
    return this.offers.names;
  }

  set canRename(can: boolean) {
    this.offer({ names: can });
  }

  /** What the cabinets are made of. Its photographs are there once `ready` resolves, for others to share. */
  get wood(): Walnut {
    return this.oak;
  }

  /** Out of the cabinets, into the room, in world space. */
  get outward(): Vector3 {
    return new Vector3(0, 0, 1).applyQuaternion(this.object.getWorldQuaternion(turn));
  }

  /** How far an open drawer reaches into the room, cm from the wall. */
  get front(): number {
    return CABINET.depth + TRAVEL + FACE.thickness;
  }

  /** What is drawn and stored, for tuning. */
  get statistics() {
    const tabs = this.allContents().reduce((sum, { bytes }) => sum + bytes, 0);
    return {
      drawers: this.current.drawers.length,
      notes: this.notes.size,
      cabinets: this.plan.cabinets,
      loose: this.loose.count,
      textureBytes: this.fronts.bytes + tabs + (this.labelSheet?.bytes ?? 0),
    };
  }

  /** Surroundings as the notebooks see them. A `BookObject` in the same light should use this environment. */
  get environment(): Texture | null {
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

  /** Other notes, or others of them in the same drawers. Drawers and folders stay open if they are still there. */
  setFiling(filing: Filing, books: readonly ShelfBook[]): void {
    const { openDrawer, opened } = this;
    const label = this.openLabel;
    const held = this.spreads.flatMap(({ sheets }) => sheets).find(({ hand }) => hand?.out);
    const hand = held?.hand ?? null;
    this.hover(null);
    this.know(books);
    this.file(filing);
    this.furnish();
    const plan =
      openDrawer === null
        ? undefined
        : this.current.drawers.find(({ id }) => id === this.heirOf(openDrawer));
    if (!plan) return;
    this.pull(plan.id, { immediate: true });
    const its = held?.note.book.id;
    const filed =
      its === undefined || its === BLANK_NOTE
        ? undefined
        : plan.folders.find(({ bookIds }) => bookIds.includes(its));
    // What is held may be filed elsewhere from now on, as when its title has changed.
    const folder =
      opened === null
        ? undefined
        : filed && !holds(plan, opened, its!)
          ? filed
          : (plan.folders.find(({ id }) => id === opened) ??
            plan.folders.find((each) => each.label === label));
    if (!folder) return;
    this.open(folder.id, { immediate: true });
    if (!held) return;
    // What is in the hand stays there. A note that the filing does not know of yet has the place of the blank one.
    const again = this.looseOf(held.note.book.id) ?? this.looseOf(BLANK_NOTE);
    if (!again) return;
    again.note = held.note;
    again.size = held.size;
    again.hand = hand;
    again.visible = held.visible;
  }

  /** Chooses cabinets of a height that suits the picture. Returns true if they are not what they were. */
  fit(viewport: Viewport): boolean {
    const { cabinets, rows } = this.plan;
    this.viewport = viewport;
    const plan = planCabinets(this.current.drawers.length, viewport, this.spareDrawers);
    if (plan.cabinets === cabinets && plan.rows === rows) {
      this.table.position.copy(tableAt(plan, viewport));
      for (const { contents } of this.pulls) contents.arrange(this.leaving);
      for (const spread of this.spreads) {
        this.layFan(spread);
        if (spread.clock < spread.departures.end) spread.wait = Infinity;
      }
      return false;
    }
    this.refill();
    return true;
  }

  book(bookId: string): ShelfBook | undefined {
    return this.notes.get(bookId)?.book;
  }

  /** Notebooks are all of one format; thickness follows the length of the note. */
  sizeOf(bookId: string): BookSize | undefined {
    const note = this.notes.get(bookId);
    return note ? sizeOf(note) : bookId === BLANK_NOTE ? sizeOf(this.blank) : undefined;
  }

  /** The folder that a note is in: in the given drawer, or else the one that is open, or else the first. */
  placeOf(bookId: string, drawerId?: string): { drawerId: string; folderId: string } | undefined {
    const wanted = drawerId ?? this.openDrawer;
    if (bookId === BLANK_NOTE) {
      const folders = this.current.drawers.find(({ id }) => id === wanted)?.folders ?? [];
      const folder = folders.find(({ id }) => id === this.opened) ?? folders[0];
      return folder && wanted ? { drawerId: wanted, folderId: folder.id } : undefined;
    }
    let first: { drawerId: string; folderId: string } | undefined;
    for (const { id, folders } of this.current.drawers) {
      const folder = folders.find(({ bookIds }) => bookIds.includes(bookId));
      if (!folder) continue;
      const place = { drawerId: id, folderId: folder.id };
      if (id === wanted) return place;
      first ??= place;
    }
    return first;
  }

  /** @internal */
  slotOf(drawerId: string): Slot | undefined {
    return this.plan.slots[this.indexOf(drawerId)];
  }

  /** @internal The place of the card that a label stands for. */
  cardOf({ drawerId, slot }: { drawerId: string | null; slot?: number }): Vector3 | undefined {
    const at = drawerId === null ? this.plan.blanks[slot ?? 0] : this.slotOf(drawerId);
    if (!at) return undefined;
    const out = this.pulls.find(({ plan }) => plan.id === drawerId)?.runner;
    const z = CABINET.depth + (out?.isOut ? TRAVEL : 0) + FACE.thickness;
    return new Vector3(at.x, faceFoot(at.row) + CARD_HEIGHT, z);
  }

  /** @internal The fan of the open folder. */
  get fan(): { fan: Fan; frame: Pose } | null {
    return this.spreads.find(({ open }) => open) ?? null;
  }

  /** @internal Folders of the open drawer. */
  get contents(): DrawerContents | null {
    return this.pulls.find(({ runner }) => runner.isOut)?.contents ?? null;
  }

  get openDrawer(): string | null {
    return this.pulls.find(({ runner }) => runner.isOut)?.plan.id ?? null;
  }

  get openFolder(): string | null {
    return this.opened;
  }

  /** What is under a ray, or null. */
  pick(raycaster: Raycaster): CabinetTarget | null {
    const ray = raycaster.ray.clone().applyMatrix4(matrix.copy(this.object.matrixWorld).invert());
    let nearest = Infinity;
    let found: CabinetTarget | null = null;
    const offer = (distance: number, target: CabinetTarget) => {
      if (distance < nearest) [nearest, found] = [distance, target];
    };
    for (const { pull, sheets, folderId, open, fan, frame } of this.spreads) {
      if (!open) continue;
      for (const { note, k, pose: at, visible, risen, hand, wanted } of sheets) {
        if (!visible || risen < 0.3) continue;
        const size = sizeOf(note);
        let distance: number;
        if (risen < 1 || hand) distance = strike(ray, at, size);
        else {
          // Where it stands in its row, however far it is drawn up; what is pointed at also keeps the place it is
          // drawn up to. So nothing slips from under the pointer, or comes under it, by moving.
          const place = fan.places[k]!;
          distance = strike(ray, fanPose(place, frame, 0, size.height, inFan), size);
          if (wanted)
            distance = Math.min(
              distance,
              strike(ray, fanPose(place, frame, 1, size.height, inFan), size),
            );
        }
        const { id: bookId } = note.book;
        const where = { drawerId: pull.plan.id, folderId };
        offer(
          distance,
          bookId === BLANK_NOTE
            ? { kind: 'blank', ...where }
            : { kind: 'notebook', ...where, bookId },
        );
      }
    }
    for (const { plan, index, runner, contents } of this.pulls) {
      if (!runner.isOut) continue;
      const slot = this.plan.slots[index]!;
      const inside = ray.clone();
      inside.origin.sub(v.set(slot.x, faceFoot(slot.row), CABINET.depth + runner.x));
      const hit = contents.pick(inside);
      if (hit)
        offer(hit.distance, {
          kind: 'folder',
          drawerId: plan.id,
          folderId: plan.folders[hit.index]!.id,
        });
    }
    const faceOf = ({ x, row }: Slot, out: number): Box3 => {
      const foot = faceFoot(row);
      return new Box3(
        new Vector3(x - FACE.width / 2, foot, CABINET.depth + out - (out > 1 ? 0 : 2)),
        new Vector3(x + FACE.width / 2, foot + FACE.height, CABINET.depth + out + FACE.thickness),
      );
    };
    this.current.drawers.forEach(({ id }, i) => {
      const slot = this.plan.slots[i]!;
      // The nudge under the pointer does not count, so that nothing slips from under it.
      const out = this.pulls.find(({ index }) => index === i)?.runner.x ?? 0;
      const distance = enter(ray.origin, ray.direction, faceOf(slot, out));
      if (distance === Infinity) return;
      const at = ray.at(distance, v);
      const onCard =
        Math.abs(at.x - slot.x) < CARD.width / 2 + CARD.rim &&
        Math.abs(at.y - faceFoot(slot.row) - CARD_HEIGHT) < CARD.height / 2 + CARD.rim;
      const renamed = onCard && out > 1 && this.canName(id);
      offer(distance, { kind: renamed ? 'label' : 'drawer', drawerId: id });
    });
    if (this.offers.drawers)
      this.plan.blanks.forEach((slot, i) =>
        offer(enter(ray.origin, ray.direction, faceOf(slot, 0)), {
          kind: 'label',
          drawerId: null,
          slot: i,
        }),
      );
    return found;
  }

  /** Eases what is pointed at out a little, and lets the last one back. A string is the id of a note. */
  hover(what: CabinetTarget | string | null): void {
    const target = typeof what === 'string' ? this.targetOf(what) : what;
    if (sameTarget(target, this.hovered)) return;
    this.hovered = target;
    const drawer =
      target?.kind === 'drawer'
        ? this.indexOf(target.drawerId)
        : target?.kind === 'label' && target.drawerId === null
          ? this.plan.slots.length + (target.slot ?? 0)
          : -1;
    if (drawer >= 0 && !this.nudges.has(drawer)) this.nudges.set(drawer, new Spring(0));
    for (const [index, nudge] of this.nudges) nudge.goal = index === drawer ? 1 : 0;
    for (const { contents, plan } of this.pulls)
      contents.raise(
        target?.kind === 'folder' && target.drawerId === plan.id
          ? contents.indexOf(target.folderId)
          : null,
      );
    for (const { sheets } of this.spreads)
      for (const each of sheets) each.wanted = isOf(target, each.note);
    // What may be asked for next is painted now.
    if (target?.kind === 'folder' && !this.opened) this.prepare(target.drawerId, target.folderId);
    this.dispatchEvent({
      type: 'hover',
      what: target,
      label: target ? this.labelOf(target) : '',
      book: target?.kind === 'notebook' ? (this.book(target.bookId) ?? null) : null,
      anchor: target ? this.anchorOf(target) : new Vector3(),
    });
  }

  labelOf(target: CabinetTarget): string {
    if (target.kind === 'notebook') return this.book(target.bookId)?.title ?? '';
    if (target.kind === 'blank') return '';
    const drawer = this.current.drawers.find(({ id }) => id === target.drawerId);
    if (target.kind !== 'folder') return drawer?.title ?? '';
    return drawer?.folders.find(({ id }) => id === target.folderId)?.label ?? '';
  }

  /** A point just above something, in world space, where a caption might stand. */
  anchorOf(target: CabinetTarget): Vector3 {
    const at = new Vector3();
    if (target.kind === 'label') {
      const card = this.cardOf(target);
      if (card) at.copy(card).add(v.set(0, CARD.height / 2 + 1.4, 0));
      return this.object.localToWorld(at);
    }
    const slot = this.slotOf(target.drawerId);
    if (!slot) return at;
    const pull = this.pulls.find(({ plan }) => plan.id === target.drawerId);
    const front = CABINET.depth + (pull?.runner.x ?? 0);
    if (target.kind === 'notebook' || target.kind === 'blank') {
      const loose = this.looseOf(target.kind === 'blank' ? BLANK_NOTE : target.bookId);
      if (loose) {
        // Above where it is drawn up to.
        const { fan, frame } = loose.spread;
        const { height } = sizeOf(loose.note);
        fanPose(fan.places[loose.k]!, frame, 1, height, inFan);
        at.set(0, height + 0.6, 0)
          .applyQuaternion(inFan.quaternion)
          .add(inFan.position);
      }
    } else if (target.kind === 'folder') {
      const index = pull?.contents.indexOf(target.folderId) ?? null;
      if (index !== null) pull!.contents.tabOf(index, at);
      at.add(v.set(slot.x, faceFoot(slot.row), front));
    } else
      at.set(
        slot.x,
        faceFoot(slot.row) + CARD_HEIGHT + CARD.height / 2 + 1.4,
        front + FACE.thickness,
      );
    return this.object.localToWorld(at);
  }

  /** Rolls a drawer out, and any other in; `null` shuts them all. */
  pull(drawerId: string | null, options: { immediate?: boolean } = {}): void {
    const index = drawerId === null ? -1 : this.indexOf(drawerId);
    const immediate = options.immediate ?? false;
    if (this.openDrawer !== drawerId) this.open(null, options);
    for (const pull of this.pulls) {
      if (pull.index === index) continue;
      if (pull.runner.isOut || (immediate && !pull.runner.atRest))
        this.send(pull, false, immediate);
    }
    if (index < 0) return;
    let pull = this.pulls.find((each) => each.index === index);
    if (!pull) {
      const plan = this.current.drawers[index]!;
      const contents = this.furnishDrawer();
      contents.fill(plan, this.leaving);
      contents.visible = true;
      pull = { plan, index, contents, runner: new Runner(), haste: 1 };
      // From where the pointer has drawn it already.
      pull.runner.x = (this.nudges.get(index)?.value ?? 0) * NUDGE;
      this.nudges.delete(index);
      this.pulls.push(pull);
    }
    if (!pull.runner.isOut || (immediate && !pull.runner.atRest)) this.send(pull, true, immediate);
  }

  /** Parts the folders of the open drawer before one of them, as a thumb does. */
  riffle(folderId: string | null): void {
    const { contents } = this;
    contents?.part(contents.indexOf(folderId ?? this.opened));
  }

  /** Opens a folder of the open drawer and fans its notebooks out, or puts them back. */
  open(folderId: string | null, options: { immediate?: boolean } = {}): void {
    const pull = this.pulls.find(({ runner }) => runner.isOut);
    const folder = pull?.contents.indexOf(folderId) ?? null;
    const id = folder === null ? null : folderId;
    if (id === this.opened && !options.immediate) return;
    this.opened = id;
    this.changed = true;
    for (const spread of [...this.spreads]) {
      if (spread.pull === pull && spread.folderId === id) continue;
      if (spread.open) this.dismiss(spread);
      // Nobody waits for one that is held while another folder is looked at.
      const held =
        spread.pull === pull && id !== null && spread.sheets.some((each) => each.hand?.out);
      if (options.immediate || held) this.vanish(spread);
    }
    if (!pull || folder === null || id === null) {
      // Notebooks that are out find their folder where it was.
      if (pull && !this.spreads.some((each) => each.pull === pull)) pull.contents.part(null);
      return;
    }
    let spread = this.spreads.find((each) => each.pull === pull && each.folderId === id);
    if (!spread) {
      const { bookIds } = pull.plan.folders[folder]!;
      const notes = this.notesOf(bookIds);
      const made: Spread = {
        pull,
        folder,
        folderId: id,
        open: true,
        fan: fanOut(1, 1),
        frame: pose(),
        sheets: [],
        clock: 0,
        way: 0,
        wish: 1,
        // Until it is arranged with others.
        wait: Infinity,
        departures: { starts: [], end: 0, rate: 1, ways: [] },
        gone: false,
      };
      made.sheets = notes.map((note, k) => ({
        note,
        spread: made,
        k,
        place: made.fan.places[0]!,
        size: sizeOf(note),
        turn: k,
        risen: 0,
        wanted: false,
        drawn: new Spring(0),
        hand: null,
        visible: true,
        ink: 0,
        pose: pose(),
      }));
      this.spreads.push((spread = made));
    }
    spread.open = true;
    spread.gone = false;
    pull.contents.empty(folder, true);
    // While others are out the thumb stays where it is, so that they find their way back.
    const alone = this.spreads.every((each) => each === spread || each.pull !== pull || each.gone);
    if (alone) pull.contents.part(folder);
    this.layFan(spread);
    if (options.immediate) {
      Object.assign(spread, { way: 1, wish: 1, wait: 0 });
      this.setClock(spread, spread.departures.end);
      pull.contents.snap();
    }
    for (const each of spread.sheets) this.pose(each);
    this.wantFronts();
    if (!options.immediate) this.dispatchEvent({ type: 'motion', kind: 'folder', strength: 0.5 });
  }

  /**
   * Takes a notebook out of its folder, which is opened if need be, and brings it to the hand.
   *
   * @param to where to hold it, in world space and a standing book's axes (see `Pose` in `@turner/shelf`)
   * @param immediate it is there in the next frame
   */
  take(
    bookId: string,
    options: { to: Pose; drawerId?: string; immediate?: boolean },
  ): TakenNotebook {
    const place = this.placeOf(bookId, options.drawerId);
    if (!place) throw new Error(`No note "${bookId}" in the cabinet`);
    const immediate = options.immediate ?? false;
    this.pull(place.drawerId, { immediate });
    this.open(place.folderId, { immediate });
    const loose = this.looseOf(bookId);
    if (!loose) throw new Error(`The folder of note "${bookId}" is too full`);
    if (loose.hand?.out) return loose.hand.taken;
    loose.hand?.arrive();
    this.hover(null);
    const { note } = loose;
    let arrive = () => {};
    const settled = new Promise<void>((resolve) => (arrive = resolve));
    const taken: TakenNotebook = {
      book: note.book,
      size: sizeOf(note),
      drawerId: place.drawerId,
      position: new Vector3(),
      quaternion: new Quaternion(),
      binding: 'coil',
      dimensions: note.dimensions,
      color: note.design.plastic,
      settled,
      artwork: async () =>
        composeNotebook(
          note,
          (await this.pictures.of(note.book)) ?? {},
          this.quality.coverPixelsPerCm,
        ),
      release: () => {
        loose.visible = false;
        this.changed = true;
        this.draw();
      },
    };
    const share = immediate ? 1 : (loose.hand?.share ?? 0);
    const at = this.toLocal(options.to);
    const way = immediate ? 0 : (loose.hand?.way ?? 0);
    loose.hand = { at, share, way, out: true, arrive, taken, time: 0 };
    loose.visible = true;
    this.fronts.want([note]);
    this.changed = true;
    this.pose(loose);
    if (immediate) arrive();
    this.dispatchEvent({ type: 'take', book: note.book });
    return taken;
  }

  /**
   * Returns a notebook to its folder, or to its place in the fan if that is open.
   *
   * @param from where it is now, if no longer where it was taken to; axes as those of `TakenNotebook`
   */
  async putBack(bookId: string, options: { from?: Pose } = {}): Promise<void> {
    const loose = this.inHand(bookId);
    if (!loose?.hand) return;
    const { hand, note } = loose;
    if (options.from) {
      copyPose(this.toLocal(fromReader(options.from, sizeOf(note))), hand.at);
      hand.share = 1;
      hand.way = 0;
    }
    hand.arrive();
    hand.out = false;
    loose.visible = true;
    this.fronts.want([note]);
    this.changed = true;
    await new Promise<void>((resolve) => (hand.arrive = resolve));
    if (!loose.hand) this.dispatchEvent({ type: 'putback', book: note.book });
  }

  /** @internal See `CabinetBrowser.adopt`. */
  adopt(bookId: string, book: ShelfBook): void {
    const loose = this.inHand(bookId);
    if (!loose?.hand) return;
    const known = this.notes.get(book.id);
    loose.note = known ?? describe(book);
    loose.size = sizeOf(loose.note);
    loose.hand.taken.book = book;
    if (!known) this.notes.set(book.id, loose.note);
    loose.ink = 0;
    this.changed = true;
    const filed = this.current.drawers.some(({ folders }) =>
      folders.some(({ bookIds }) => bookIds.includes(book.id)),
    );
    if (filed) this.refill();
  }

  /** Shows what is being written on the card of a drawer, with its caret or selection; null shows the card itself. */
  setLabelDraft(draft: LabelDraft | null): void {
    this.draft = draft;
    this.changed = true;
    if (!draft) {
      this.written?.dispose();
      this.written = null;
      return;
    }
    if (!this.written) {
      this.written = new WrittenCard(this.paper);
      this.object.add(this.written.mesh);
      this.relight();
    }
    this.written.write(draft);
  }

  /** @internal The drawer that is where one with this id was before the filing changed. */
  heirOf(drawerId: string): string {
    return this.seats.heirs.get(drawerId) ?? drawerId;
  }

  /** @internal The blank drawer that a name is for. The next new drawer takes its place. */
  christen(slot: number): void {
    this.christened = slot;
  }

  /**
   * @internal The place between the letters of the draft that a ray points to, or null beside the card.
   * @param beyond also beside the card
   */
  offsetUnder(raycaster: Raycaster, beyond = false): number | null {
    const card = this.draft && this.cardOf({ ...this.draft, slot: this.christened });
    if (!card || !this.written) return null;
    const ray = raycaster.ray.clone().applyMatrix4(matrix.copy(this.object.matrixWorld).invert());
    const at = ray.at((card.z - ray.origin.z) / ray.direction.z, new Vector3()).sub(card);
    const beside = Math.abs(at.x) > CARD.width / 2 || Math.abs(at.y) > CARD.height / 2;
    return beside && !beyond ? null : this.written.offsetAt(at.x, at.y);
  }

  /** @internal Whether the card of a drawer may be written anew. */
  canName(drawerId: string): boolean {
    return this.offers.names && drawerId !== UNFILED_DRAWER;
  }

  /** Moves the hand that a notebook is on its way to, or that it has just left; one that is in it goes along. */
  carry(bookId: string, to: Pose): void {
    const loose = this.inHand(bookId);
    if (!loose?.hand) return;
    copyPose(this.toLocal(to), loose.hand.at);
    this.changed = true;
    this.draw();
  }

  /** Leaves a notebook out of the very next picture, or draws it again, whatever it is doing. */
  show(bookId: string, visible: boolean): void {
    const loose = this.looseOf(bookId);
    if (!loose || loose.visible === visible) return;
    loose.visible = visible;
    this.changed = true;
    this.draw();
  }

  /** Where a notebook is if it is out of its folder, in world space and a standing book's axes. */
  poseOf(bookId: string): Pose | undefined {
    const loose = this.looseOf(bookId);
    return loose && this.toWorld(loose.pose);
  }

  /**
   * Advances movements by `dt` seconds and makes textures and shadows ready for the view. Call before
   * rendering. Returns true if anything has changed since the last frame.
   */
  update(dt: number, { renderer, camera }: CabinetView): boolean {
    const step = Math.min(dt, 0.1);
    this.time += step;
    let changed = false;
    if (!this.reflections) {
      this.reflections = bakeReflections(renderer);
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
    if (this.loaded && this.letter(renderer)) changed = true;
    if (this.write(step, renderer)) changed = true;
    if (this.slide(step)) changed = true;
    if (this.move(step)) changed = true;
    if (this.changed) changed = true;
    this.changed = false;

    this.object.updateMatrixWorld();
    this.look(camera);
    if (!this.stirred.isEmpty())
      this.lights.refresh(this.stirred.applyMatrix4(this.object.matrixWorld));
    this.stirred.makeEmpty();
    if (this.lights.follow(this.focus, this.outward, this.radius, step)) changed = true;

    const still = this.reducedMotion || !this.atmosphere;
    const time = still ? 0 : this.time;
    this.lights.paint(renderer, time, !still);
    const { y: height } = renderer.getDrawingBufferSize(drawingBuffer);
    this.atmosphere?.follow(camera, this.focus, this.outward, this.lights, height, time);
    return changed || !still;
  }

  dispose(): void {
    this.preference?.removeEventListener('change', this.onPreference);
    this.abort.abort();
    this.clear();
    this.setLabelDraft(null);
    this.ownTable?.geometry.dispose();
    this.ownTable?.dispose();
    const materials = this.materials();
    for (const contents of this.spare.splice(0)) contents.dispose();
    for (const shape of Object.values(this.shapes)) shape.dispose();
    for (const { bitmap } of this.icons.values()) bitmap.close();
    this.loose.dispose();
    this.fronts.dispose();
    this.pictures.dispose();
    this.setting.dispose();
    this.lights.dispose();
    this.atmosphere?.dispose();
    this.reflections?.dispose();
    this.oak.map?.dispose();
    this.oak.normalMap?.dispose();
    this.cardShadow.dispose();
    for (const material of materials) material.dispose();
    this.object.removeFromParent();
  }

  private readonly onPreference = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
  };

  private indexOf(drawerId: string): number {
    return this.current.drawers.findIndex(({ id }) => id === drawerId);
  }

  private targetOf(bookId: string): CabinetTarget | null {
    const place = this.placeOf(bookId);
    return place ? { kind: 'notebook', ...place, bookId } : null;
  }

  private get spareDrawers(): number {
    return this.offers.drawers ? 1 : 0;
  }

  /** What else the reader may do from now on. */
  private offer(change: Partial<typeof this.offers>): void {
    const { notes, drawers } = this.offers;
    this.offers = { ...this.offers, ...change };
    this.hover(null);
    if (notes !== this.offers.notes || drawers !== this.offers.drawers) this.refill();
  }

  private get openLabel(): string | undefined {
    const { opened } = this;
    const drawer = this.current.drawers.find(({ id }) => id === this.openDrawer);
    return drawer?.folders.find(({ id }) => id === opened)?.label;
  }

  private refill(): void {
    this.setFiling(
      this.current,
      [...this.notes.values()].map(({ book }) => book),
    );
  }

  /** Has a folder ready in drawers that hold nothing, for the first note. */
  private file(filing: Filing): void {
    const drawers = filing.drawers.map((drawer): DrawerPlan => {
      const id = `${drawer.id}/`;
      const folders = drawer.folders.filter((folder) => folder.id !== id);
      if (!folders.length && this.offers.notes)
        folders.push({ id, label: '', color: BUFF, bookIds: [] });
      return { ...drawer, folders };
    });
    const plan = planCabinets(drawers.length, this.viewport, this.spareDrawers);
    this.current = { drawers: this.seats.assign(drawers, plan, this.christened) };
  }

  /** The notebooks of a folder: at the end, one for a new note. */
  private notesOf(bookIds: readonly string[]): Note[] {
    const notes = bookIds.flatMap((id) => this.notes.get(id) ?? []);
    const { capacity } = this.fronts;
    return this.offers.notes
      ? [...notes.slice(0, capacity - 1), this.blank]
      : notes.slice(0, capacity);
  }

  private know(books: readonly ShelfBook[]): void {
    const before = new Map(this.notes);
    this.notes.clear();
    for (const book of books) {
      const known = before.get(book.id);
      const same = known && JSON.stringify(known.book) === JSON.stringify(book);
      if (known && !same) this.pictures.forget(book.id);
      this.notes.set(book.id, same ? known : describe(book));
    }
  }

  private allContents(): DrawerContents[] {
    return [...this.pulls.map(({ contents }) => contents), ...this.spare];
  }

  private materials(): MeshStandardMaterial[] {
    return [
      this.oak,
      this.faceOak,
      this.trayOak,
      this.brass,
      this.steel,
      this.paper,
      this.card,
      ...this.loose.materials,
      ...(this.written?.materials ?? []),
      ...this.setting.materials,
      ...this.allContents().flatMap(({ materials }) => materials),
    ];
  }

  private relight(): void {
    const intensity = this.lights.environmentIntensity;
    const environment = this.reflections?.texture ?? null;
    for (const material of this.materials()) {
      material.envMapIntensity = intensity;
      if (material.envMap === environment) continue;
      material.envMap = environment;
      material.needsUpdate = true;
    }
  }

  /** Cabinets, faces, their fittings and cards. */
  private furnish(): void {
    this.clear();
    const { drawers } = this.current;
    const plan = (this.plan = this.seats.arrange(
      planCabinets(drawers.length, this.viewport, this.spareDrawers),
    ));
    this.table.position.copy(tableAt(plan, this.viewport));
    const { width, depth } = CABINET;
    const extent = {
      minX: -plan.width / 2,
      maxX: plan.width / 2,
      minZ: 0,
      // The floor goes on behind the table.
      maxZ: Math.max(depth + TRAVEL, this.table.position.z - 210),
      // The room is as high as it would be with bookcases in it.
      height: Math.max(plan.height, 225),
    };
    const cases = Array.from({ length: plan.cabinets }, (_, i) => i);
    this.setting.build(extent, [{ cases, x: 0, z: 0, rotation: 0, width: plan.width }]);
    this.lights.fit(extent, depth, { first: 0, pitch: 94 }, false);

    const slots = [...plan.slots, ...plan.blanks];
    const add = (mesh: InstancedMesh): InstancedMesh => {
      mesh.castShadow = mesh.receiveShadow = true;
      this.furniture.push(mesh);
      this.object.add(mesh);
      return mesh;
    };
    const carcases = add(new InstancedMesh(carcase(plan.rows), this.oak, plan.cabinets));
    for (const i of cases)
      carcases.setMatrixAt(i, matrix.makeTranslation((i - (plan.cabinets - 1) / 2) * width, 0, 0));
    carcases.computeBoundingSphere();
    this.faces = add(new InstancedMesh(face(), this.faceOak, slots.length));
    cutBoards(
      this.faces,
      slots.map(({ x, row }) => Math.round(x / width) * 7 + row),
    );
    this.fittings = add(new InstancedMesh(hardware(), this.brass, slots.length));

    const pixels = Math.min(
      this.print.card,
      Math.sqrt(CARD_BYTES / (slots.length * CARD.width * CARD.height * 5.34)),
    );
    const sheet = new Sheet(
      Math.round(CARD.width * pixels),
      Math.round(CARD.height * pixels),
      slots.length,
    );
    this.labelSheet = sheet;
    this.paper.map = sheet.texture;
    this.paper.needsUpdate = true;
    this.labels = add(papers(CARD, sheet, this.paper, slots.length));
    this.labels.castShadow = false;
    this.unlabelled = slots.map((_, i) => i);
    slots.forEach((_, i) => this.placeFace(i, 0));
    // An open drawer would leave the sphere that is worked out for shut ones.
    for (const mesh of [this.faces, this.fittings, this.labels]) mesh.frustumCulled = false;
    for (const drawer of drawers) void this.fetchIcon(drawer);
    this.relight();
    this.lights.refresh();
    this.changed = true;
  }

  private clear(): void {
    for (const spread of [...this.spreads]) this.close(spread);
    for (const { contents } of this.pulls) this.putAway(contents);
    this.pulls = [];
    this.nudges.clear();
    this.opened = this.hovered = null;
    for (const mesh of this.furniture) {
      mesh.geometry.dispose();
      mesh.dispose();
      this.object.remove(mesh);
    }
    this.furniture = [];
    this.labelSheet?.dispose();
    this.labelSheet = null;
  }

  /** Of a drawer, or after all of those of a blank one. */
  private seatAt(index: number): Slot {
    const { slots, blanks } = this.plan;
    return slots[index] ?? blanks[index - slots.length]!;
  }

  private placeFace(index: number, out: number): void {
    const { x, row } = this.seatAt(index);
    const z = CABINET.depth + out;
    const y = faceFoot(row);
    matrix.makeTranslation(x, y, z);
    this.faces.setMatrixAt(index, matrix);
    this.fittings.setMatrixAt(index, matrix);
    matrix.makeTranslation(x, y + CARD_HEIGHT, z + FACE.thickness + 0.1);
    this.labels.setMatrixAt(index, matrix);
    for (const mesh of [this.faces, this.fittings, this.labels])
      mesh.instanceMatrix.needsUpdate = true;
  }

  private async fetchIcon({ icon, id }: DrawerPlan): Promise<void> {
    if (!icon || !('url' in icon) || this.icons.has(icon.url)) return;
    const { renewIcon } = this;
    const image = await loadCoverImage(icon.url, {
      signal: this.abort.signal,
      maxSize: 256,
      ...(renewIcon && { renew: (failed: string) => renewIcon(id, failed) }),
    });
    if (!image) return;
    if (this.abort.signal.aborted || this.icons.has(icon.url)) return image.bitmap.close();
    this.icons.set(icon.url, image);
    const index = this.indexOf(id);
    if (index >= 0) this.unlabelled.push(index);
  }

  /** Letters a few cards and tabs, and paints a front or two. */
  private letter(renderer: WebGLRenderer): boolean {
    let changed = false;
    const start = performance.now();
    while (this.unlabelled.length && performance.now() - start < 5) {
      const index = this.unlabelled.shift()!;
      const drawer = this.current.drawers[index];
      const url = drawer?.icon && 'url' in drawer.icon ? drawer.icon.url : '';
      this.labelSheet!.paint(renderer, index, (ctx, area) => {
        if (drawer) return paintCard(ctx, area, drawer, this.icons.get(url));
        // Drawers that have no use yet have a blank card.
        ctx.fillStyle = '#e2d7bd';
        ctx.fillRect(0, 0, area.width, area.height);
      });
      changed = true;
    }
    if (changed) this.labelSheet!.flush(renderer);
    // Nobody is to see a tab without letters: they are written before the drawer is out.
    for (const { contents } of this.pulls) if (contents.letter(renderer)) changed = true;
    if (this.fronts.paint(renderer, this.hurried)) this.changed = changed = true;
    if (!this.unlabelled.length && this.onLettered) {
      this.onLettered();
      this.onLettered = null;
    }
    return changed;
  }

  /** Letters the card that is being written on, and keeps it on its drawer. */
  private write(dt: number, renderer: WebGLRenderer): boolean {
    const { draft, written } = this;
    if (!draft || !written) return false;
    const drawer = this.current.drawers.find(({ id }) => id === draft.drawerId);
    const card = this.cardOf({ ...draft, slot: this.christened });
    if (card) {
      written.mesh.setMatrixAt(0, matrix.makeTranslation(card.x, card.y, card.z + 0.13));
      written.mesh.instanceMatrix.needsUpdate = true;
    }
    const { icon } = drawer ?? {};
    const picture = icon && 'url' in icon ? this.icons.get(icon.url) : undefined;
    return written.update(dt, renderer, drawer, picture);
  }

  private furnishDrawer(): DrawerContents {
    const folders = Math.max(1, ...this.current.drawers.map((drawer) => drawer.folders.length));
    const at = this.spare.findIndex(({ capacity }) => capacity >= folders);
    if (at >= 0) return this.spare.splice(at, 1)[0]!;
    for (const contents of this.spare.splice(0)) contents.dispose();
    const { tab } = this.print;
    const parts: DrawerParts = {
      ...this.shapes,
      oak: this.trayOak,
      wood: this.oak,
      steel: this.steel,
      card: this.card,
      cardShadow: this.cardShadow,
      paper: this.paper,
    };
    const contents = new DrawerContents(parts, folders, {
      width: Math.round((FOLDER.tabWidth - 0.9) * tab),
      height: Math.round((FOLDER.tab - 0.5) * tab),
    });
    this.object.add(contents);
    for (const material of contents.materials) {
      material.envMap = this.reflections?.texture ?? null;
      material.envMapIntensity = this.lights.environmentIntensity;
    }
    return contents;
  }

  private putAway(contents: DrawerContents): void {
    contents.visible = false;
    if (this.spare.length < 2) this.spare.push(contents);
    else contents.dispose();
  }

  private send(pull: Pull, out: boolean, immediate: boolean): void {
    pull.runner.send(out);
    this.changed = true;
    if (immediate || this.reducedMotion) {
      pull.runner.snap();
      if (immediate) pull.contents.snap();
      this.placeDrawer(pull);
      return;
    }
    this.dispatchEvent({ type: 'motion', kind: out ? 'pull' : 'push', strength: 0.7 });
  }

  private placeDrawer({ index, runner, contents }: Pull): void {
    const slot = this.plan.slots[index]!;
    this.placeFace(index, runner.x);
    contents.position.set(slot.x, faceFoot(slot.row), CABINET.depth + runner.x);
    this.stirDrawer(slot);
  }

  /** Has the shadows drawn again where a drawer may be. */
  private stirDrawer({ x, row }: Slot): void {
    const foot = faceFoot(row);
    this.stirred.expandByPoint(v.set(x - 26, foot - 2, CABINET.depth - 2));
    this.stirred.expandByPoint(v.set(x + 26, foot + FACE.height + 4, this.front + 3));
  }

  /** Moves drawers and what stands in them. */
  private slide(dt: number): boolean {
    let changed = false;
    for (const [index, nudge] of this.nudges) {
      if (nudge.value === nudge.goal && !nudge.velocity) {
        if (!nudge.goal) this.nudges.delete(index);
        continue;
      }
      nudge.step(dt, nudge.goal ? 12 : 8);
      if (Math.abs(nudge.value - nudge.goal) < 0.003 && Math.abs(nudge.velocity) < 0.02)
        nudge.snap();
      if (this.pulls.some((each) => each.index === index)) continue;
      this.placeFace(index, nudge.value * NUDGE);
      this.stirDrawer(this.seatAt(index));
      changed = true;
    }
    for (const pull of [...this.pulls]) {
      const { runner, contents, index } = pull;
      // A drawer is shut once its notebooks are in it again.
      const waits =
        !runner.isOut &&
        this.spreads.some(
          ({ pull: its, gone, sheets }) =>
            its === pull && !gone && sheets.some(({ risen }) => risen > LOOSE),
        );
      if (waits) changed = true;
      else if (!runner.atRest) {
        runner.step(dt, (kind, speed) =>
          this.dispatchEvent({ type: 'motion', kind, strength: Math.min(1, speed / 120) }),
        );
        this.placeDrawer(pull);
        changed = true;
      } else runner.step(dt);
      if (contents.step(dt, runner.acceleration)) {
        this.stirDrawer(this.plan.slots[index]!);
        changed = true;
      }
      const used = this.spreads.some((spread) => spread.pull === pull);
      if (runner.isOut || !runner.atRest || used) continue;
      this.pulls.splice(this.pulls.indexOf(pull), 1);
      this.putAway(contents);
      changed = true;
    }
    return changed;
  }

  /** Notes of a folder in the order in which they leave it for the fan. */
  private readonly leaving = (bookIds: readonly string[]): Note[] => {
    const notes = this.notesOf(bookIds);
    return this.fanOf(notes.length).order.map((k) => notes[k]!);
  };

  private fanOf(count: number): Fan {
    return fanOut(count, this.viewport.width / this.viewport.height);
  }

  private layFan(spread: Spread): void {
    const { pull, folder, sheets, clock, departures: before } = spread;
    const { contents } = pull;
    const fan = (spread.fan = this.fanOf(sheets.length));
    const slot = this.plan.slots[pull.index]!;
    const frame = (spread.frame = fanFrame(slot, fan, contents.footOf(folder)));
    const away = new Vector3(slot.x, faceFoot(slot.row), CABINET.depth + TRAVEL);
    const between = clock > 0 && clock < before.end;
    spread.departures = departures(
      fan.order.map((k, turn) => {
        const each = sheets[k]!;
        each.turn = turn;
        each.place = fan.places[k]!;
        const home = contents.homeOf(folder, turn, pose(), true);
        home.position.add(away);
        return {
          home,
          fan: fanPose(each.place, frame, 0, each.size.height, pose()),
          size: each.size,
        };
      }),
      frame,
      between ? before : undefined,
    );
    this.setClock(spread, before.end ? (clock / before.end) * spread.departures.end : 0);
    this.changed = true;
  }

  private setClock(spread: Spread, clock: number): void {
    const { starts, end } = spread.departures;
    spread.clock = Math.min(end, Math.max(0, clock));
    for (const each of spread.sheets)
      each.risen = Math.min(1, Math.max(0, (spread.clock - starts[each.turn]!) / FLIGHT));
    // Not a rounding error short of it.
    if (spread.clock === end) for (const each of spread.sheets) each.risen = 1;
  }

  /** Sends the notebooks of a folder back into it. */
  private dismiss(spread: Spread): void {
    spread.open = false;
    for (const each of spread.sheets) each.wanted = false;
  }

  /** Puts the notebooks of a folder back at once, but for one that is in the hand. */
  private vanish(spread: Spread): void {
    this.setClock(spread, 0);
    if (spread.sheets.some(({ hand }) => hand)) spread.gone = true;
    else this.close(spread);
  }

  /** Ends the opening of a folder, wherever its notebooks are. */
  private close(spread: Spread): void {
    this.spreads.splice(this.spreads.indexOf(spread), 1);
    spread.pull.contents.empty(spread.folder, false);
    for (const { hand } of spread.sheets) hand?.arrive();
    const { pull, open } = spread;
    if (!open && !this.spreads.some((each) => each.pull === pull)) pull.contents.part(null);
    // What had to wait for a place in the sheet has it now.
    this.wantFronts();
    this.changed = true;
  }

  private looseOf(bookId: string): Loose | undefined {
    const its = this.spreads
      .flatMap(({ sheets }) => sheets)
      .filter(({ note }) => note.book.id === bookId);
    return its.find(({ hand }) => hand?.out) ?? its.find(({ spread }) => spread.open) ?? its[0];
  }

  private inHand(bookId: string): Loose | undefined {
    const loose = this.looseOf(bookId);
    return loose?.hand ? loose : undefined;
  }

  /** Has all that is out painted. What is on its way back keeps its place until it is home. */
  private wantFronts(): void {
    const out = [...this.spreads].sort((a, b) => Number(a.open) - Number(b.open));
    if (out.length) this.fronts.want(out.flatMap(({ sheets }) => sheets.map(({ note }) => note)));
  }

  /** Has the notebooks of a folder painted before it is opened. */
  private prepare(drawerId: string, folderId: string): void {
    const drawer = this.current.drawers.find(({ id }) => id === drawerId);
    const folder = drawer?.folders.find(({ id }) => id === folderId);
    if (folder) this.fronts.want(this.notesOf(folder.bookIds));
  }

  /** Moves notebooks between folders, fans and the hand, and draws them. */
  private move(dt: number): boolean {
    if (!this.spreads.length) {
      if (!this.loose.count) return false;
      this.loose.count = 0;
      return true;
    }
    let moving = false;
    const time = this.reducedMotion ? dt * 3 : dt;
    for (const pull of this.pulls) this.arrange(pull);
    for (const spread of [...this.spreads]) {
      const { pull, sheets, gone } = spread;
      // What moves with the drawer moves with it.
      if (!pull.runner.atRest) moving = true;
      if (!gone && this.run(spread, time)) moving = true;
      const settled = spread.clock === spread.departures.end;
      const handled = sheets.some(({ hand }) => hand);
      if (handled && settled && !gone) direct(sheets, spread.frame);
      for (const each of sheets) {
        const { drawn, hand } = each;
        if (handled || !spread.open) {
          if (drawn.value || drawn.velocity) moving = true;
          advance(each, time);
        } else {
          drawn.goal = settled && each.wanted ? 1 : 0;
          if (drawn.value !== drawn.goal || drawn.velocity) {
            drawn.step(time, 11);
            if (Math.abs(drawn.value - drawn.goal) < 0.003 && Math.abs(drawn.velocity) < 0.02)
              drawn.snap();
            moving = true;
          }
        }
        if (each.ink < 1 && this.fronts.find(each.note.book.id)) {
          // Printed at once while nobody can see it, or else quickly.
          each.ink = each.risen < 0.25 ? 1 : Math.min(1, each.ink + dt * 5);
          moving = true;
        }
        if (hand && this.reach(each, hand, time)) moving = true;
      }
      if (spread.open || spread.clock > 0 || sheets.some(({ hand }) => hand)) continue;
      this.close(spread);
      moving = true;
    }
    if (!moving && !this.changed) return false;
    this.draw();
    return true;
  }

  /** Writes down where the notebooks outside folders are, for the next picture. */
  private draw(): void {
    let count = 0;
    for (const spread of this.spreads)
      for (const each of spread.sheets) {
        this.pose(each);
        // Also where one has been left out, as its shadow goes with it.
        this.stirred.expandByPoint(each.pose.position);
        // A folder has room for a few. The others follow when those have left.
        const inside = each.risen === 0 && !each.hand?.share;
        if (inside && each.turn >= PLACES) continue;
        if (!each.visible || count >= this.loose.capacity) continue;
        this.loose.place(count, each.pose, each.note);
        this.loose.dress(count, each.note);
        const cell = this.fronts.find(each.note.book.id);
        const light = SHADE + (1 - SHADE) * smooth(each.hand?.share ?? 0);
        this.loose.print(count, cell ?? NOTHING, cell ? each.ink : 0, light);
        count++;
      }
    this.loose.count = count;
    if (!this.stirred.isEmpty()) this.stirred.expandByScalar(26);
  }

  /** Lets folders of a drawer open and close, so that their notebooks do not meet. */
  private arrange(pull: Pull): void {
    const { contents } = pull;
    const its = this.spreads.filter((spread) => spread.pull === pull && !spread.gone);
    const settled = (spread: Spread) => spread.wish === wishOf(spread) && spread.wait < Infinity;
    if (its.every(settled)) {
      const [one, another] = its;
      if (one?.open && !another && one.clock === one.departures.end) contents.part(one.folder);
      return;
    }
    // One that comes back from the hand finds its row as it was, and all are in their rows before they go.
    for (const { open, sheets } of its)
      if (!open && sheets.some(({ hand, drawn }) => (hand ? its.length > 1 : drawn.value > 0.04)))
        return;
    if (its.some(({ open }) => open)) {
      const blocked = this.spreads.some(
        (other) =>
          other.pull !== pull &&
          !other.gone &&
          other.clock > 0 &&
          !other.sheets.some(({ hand }) => hand),
      );
      if (blocked || pull.runner.x <= ROOM * TRAVEL) return;
    }
    const { gap, free } = thumb(its, contents.gap);
    if (free.every(settled)) return;
    contents.part(gap);
    // The folders may have moved since.
    for (const spread of free) {
      this.layFan(spread);
      spread.wish = wishOf(spread);
    }
    pull.haste = arrange(free);
  }

  /** Moves notebooks between a folder and its fan. Returns true if any have moved. */
  private run(spread: Spread, dt: number): boolean {
    const { pull, wish, clock, wait } = spread;
    // All clocks of a drawer keep the same time, as they are arranged by it.
    const awaited = this.spreads.some(
      (each) => each.pull === pull && each.way > 0 && each.sheets.some(({ hand }) => hand),
    );
    tick(spread, dt * (awaited ? Math.max(pull.haste, HASTE) : pull.haste));
    this.setClock(spread, spread.clock);
    return spread.clock !== clock || wait > 0 || wish !== wishOf(spread);
  }

  /** Reports that a notebook has come to the hand or its row. Returns false once there is nothing more to see of it. */
  private reach(loose: Loose, hand: Hand, dt: number): boolean {
    if (loose.spread.gone) hand.share = hand.out ? 1 : 0;
    if (hand.out && hand.share === 1) {
      hand.way = 0;
      hand.time += dt;
      hand.arrive();
      return loose.visible && !this.reducedMotion;
    }
    hand.time = 0;
    if (!hand.out && hand.share === 0) {
      loose.hand = null;
      hand.arrive();
    }
    return true;
  }

  /** Works out where a notebook is. */
  private pose(loose: Loose): void {
    const { spread, turn: j, place, size, risen, drawn, hand, pose: out } = loose;
    const { pull, folder, frame } = spread;
    if (hand && (risen === 1 || spread.gone))
      handPose(place, frame, drawn.value, hand.at, hand.share, size.height, out);
    else {
      const slot = this.plan.slots[pull.index]!;
      fanPose(place, frame, drawn.value, size.height, inFan);
      copyPose(inFan, out);
      if (risen < 1) {
        pull.contents.homeOf(folder, j, home);
        home.position.add(v.set(slot.x, faceFoot(slot.row), CABINET.depth + pull.runner.x));
        flightPose(home, inFan, frame, risen, out);
      }
    }
    if (!hand) return;
    if (hand.out && hand.share === 1 && !this.reducedMotion) {
      // A hand is never quite still.
      const ease = Math.min(1, hand.time / 1.5);
      out.position.y += ease * 0.25 * Math.sin(1.5 * hand.time);
      turn.setFromAxisAngle(UP, ease * 0.03 * Math.sin(0.9 * hand.time));
      out.quaternion.premultiply(turn);
    }
    const { position, quaternion } = toReader(this.toWorld(out), size);
    hand.taken.position.copy(position);
    hand.taken.quaternion.copy(quaternion);
  }

  private toWorld(local: Pose): Pose {
    const quaternion = this.object.getWorldQuaternion(new Quaternion());
    return {
      position: this.object.localToWorld(local.position.clone()),
      quaternion: quaternion.multiply(local.quaternion),
    };
  }

  private toLocal(world: Pose): Pose {
    const quaternion = this.object.getWorldQuaternion(new Quaternion()).invert();
    return {
      position: this.object.worldToLocal(world.position.clone()),
      quaternion: quaternion.multiply(world.quaternion),
    };
  }

  /** Finds what the camera looks at, for the light to follow. */
  private look(camera: PerspectiveCamera): void {
    const eye = camera.getWorldPosition(new Vector3());
    const ahead = camera.getWorldDirection(new Vector3());
    const { outward } = this;
    const front = this.object.localToWorld(new Vector3(0, 0, CABINET.depth + 12));
    const toward = -ahead.dot(outward);
    const depth = eye.clone().sub(front).dot(outward);
    const distance = toward > 0.05 ? Math.min(1500, Math.max(20, depth / toward)) : 200;
    this.focus.copy(eye).addScaledVector(ahead, distance);
    const tall = distance / distanceOf(1);
    this.radius = Math.round((Math.max(1, camera.aspect) * tall) / 2 / 10) * 10;
  }
}

/** Whether the notebooks of a folder belong in the fan. One that is held finds it as it was. */
const wishOf = ({ open, sheets }: Spread): 1 | -1 =>
  open || sheets.some(({ hand }) => hand) ? 1 : -1;

/** Distance at which a ray meets a standing book, or infinity. */
function strike(ray: Ray, at: Pose, { width, height, thickness }: BookSize): number {
  const inverse = at.quaternion.clone().invert();
  const box = new Box3(
    new Vector3(-thickness / 2, 0, -width / 2),
    new Vector3(thickness / 2, height, width / 2),
  );
  return enter(
    ray.origin.clone().sub(at.position).applyQuaternion(inverse),
    ray.direction.clone().applyQuaternion(inverse),
    box,
  );
}

/** Distance at which a ray enters a box, or infinity. */
function enter(origin: Vector3, direction: Vector3, { min, max }: Box3): number {
  let [near, far] = [0, Infinity];
  for (const axis of ['x', 'y', 'z'] as const) {
    const [from, along] = [origin[axis], direction[axis]];
    if (Math.abs(along) < 1e-9) {
      if (from < min[axis] || from > max[axis]) return Infinity;
      continue;
    }
    const [a, b] = [(min[axis] - from) / along, (max[axis] - from) / along];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far ? near : Infinity;
}

const holds = ({ folders }: DrawerPlan, folderId: string, bookId: string): boolean =>
  folders.some(({ id, bookIds }) => id === folderId && bookIds.includes(bookId));

const isOf = (target: CabinetTarget | null, { book }: Note): boolean =>
  target?.kind === 'notebook'
    ? target.bookId === book.id
    : target?.kind === 'blank' && book.id === BLANK_NOTE;

export function sameTarget(a: CabinetTarget | null, b: CabinetTarget | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind || a.drawerId !== b.drawerId) return false;
  if (a.kind === 'drawer') return true;
  if (a.kind === 'label') return a.slot === (b as typeof a).slot;
  if (a.folderId !== (b as typeof a).folderId) return false;
  return a.kind !== 'notebook' || a.bookId === (b as typeof a).bookId;
}
