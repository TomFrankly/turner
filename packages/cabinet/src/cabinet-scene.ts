import type { BookSize, ShelfBook } from '@turner/core';
import { type CoverImage, loadCoverImage, loadFonts } from '@turner/cover';
import { type DrawerPlan, type Filing, type FolderPlan, UNFILED_DRAWER } from '@turner/library';
import { type Quality, QUALITY, Spring } from '@turner/scene';
import type { Mood, Pose, RenewPicture } from '@turner/shelf';
import {
  Atmosphere,
  bakeReflections,
  brass,
  fromReader,
  Lights,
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
  HemisphereLight,
  MathUtils,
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
import { iconOn, paintCard, paperMaterial, papers } from './cards.ts';
import { writeDates } from './contents-list.ts';
import { CABINET_FONTS, loadHand } from './fonts.ts';
import { DrawerContents, type DrawerParts } from './drawer.ts';
import { BEHIND, flickFrame, flickRange, flickSpot } from './flick.ts';
import {
  arrange,
  departures,
  FLIGHT,
  cover,
  flightPose,
  type Party,
  thumb,
  tick,
} from './flight.ts';
import { Fronts } from './fronts.ts';
import { WrittenCard } from './label.ts';
import { FolderLight, type Hanging, LAMP_AT } from './folder-light.ts';
import { HOME } from './binder.ts';
import { LaidFolder } from './laid-folder.ts';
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
import { FOOT, PLACES } from './leaning.ts';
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
import { MOVE, SHOWN } from './pile.ts';
import { Seats } from './seats.ts';
import { cutBoards, Oak } from './oak.ts';
import { Runner } from './runner.ts';
import {
  copyPose,
  during,
  handPose,
  LIFTED,
  liftPose,
  pose,
  RETURN,
  type Spot,
  spotPose,
  TAKE,
  UNDER,
  underPose,
} from './spots.ts';
import type {
  CabinetEventMap,
  CabinetSceneOptions,
  CabinetTarget,
  CabinetView,
  FolderView,
  LabelDraft,
  TakenNotebook,
} from './types.ts';
import {
  distanceOf,
  farEdge,
  flickView,
  standpoint,
  hangingAt,
  hangingView,
  listIn,
  tableAt,
  type View,
} from './views.ts';

/** Resolution of what is lettered and printed, in pixels a cell or a centimetre, and how many fronts are kept. */
const PRINT: Record<
  Quality,
  {
    front: { width: number; height: number };
    fronts: number;
    tab: number;
    card: number;
    list: number;
  }
> = {
  least: { front: { width: 288, height: 410 }, fronts: 18, tab: 20, card: 14, list: 34 },
  low: { front: { width: 400, height: 568 }, fronts: 20, tab: 24, card: 18, list: 44 },
  medium: { front: { width: 512, height: 728 }, fronts: 28, tab: 34, card: 26, list: 50 },
  high: { front: { width: 640, height: 910 }, fronts: 32, tab: 40, card: 30, list: 58 },
};
/** Notebooks that are drawn outside of folders at the most, while one folder is exchanged for another. */
const LOOSE_ONES = 40;
/** The cards of all drawers together take no more than this, bytes with mipmaps. */
const CARD_BYTES = 12e6;

/** A drawer is drawn out this far under the pointer, cm. */
const NUDGE = 1.7;
/** Share of the sun that falls on what the reader stands before: white labels would glare in all of it. */
const SHADE = 0.42;
/** Colour of a folder that is as new as what will be in it. */
const BUFF = '#e2c48d';
/** How much faster notebooks come out while one is waited for. */
const HASTE = 1.5;
/** Share of its way from which a notebook no longer moves with the drawer. */
const LOOSE = 0.2;
/** Share of the way home, and time in which notebooks go back into a folder that stays, s, from which it can be heard. */
const HEARD = { folder: 0.34, notebooks: 0.3 };
/** How far one is drawn up before it goes to the hand: from the others in a crate, or out of a folder, cm. */
const DRAWN = { crate: 6, folder: 27 };
/** How much lower than the last in a crate one goes that is to vanish behind it, cm. */
const SUNK = 3;
/** The hand waits until one that is on its way back is this near to its place. */
const NEAR = { pile: 0.45, crate: 0.001 };
/** The next folder leaves the drawer once another is this near to its place in it, as share of the way. */
const PASS = 0.2;
/** A drawer opens or shuts once a folder that would be in its way is this near to its place. */
const CLEAR = 0.12;
/** Shares of its way in which the reader draws back a little. */
const OPENING = [-0.25, 0.7] as const;
const SHUTTING = [0.1, 1.1] as const;
const NOWHERE = new Box3(new Vector3(), new Vector3());
/** What is left of the room's light around an open folder: of the sun, the lamp, and what comes from everywhere. */
const QUIET = { sun: 0.06, lamp: 0.35, bounce: 1.2, environment: 0.95 };
/** How fast it goes, and how fast the light for the folder follows to another drawer, 1/s. */
const HUSH = 4;
const FOLLOW = 6;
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
  /** The folder itself, in the air; otherwise it stays in the drawer, and its notebooks stand over it. */
  laid: LaidFolder | null;
  /** Nothing but one notebook goes from the drawer to the hand. */
  direct: boolean;
  /** The plane in which they are laid out. */
  frame: Pose;
  /** Number of the one in front, of those that are flicked through. */
  focus: Spring;
  sheets: Loose[];
  /** Does not wait for what is in the hand, as another folder or drawer is looked at. */
  leaves: boolean;
  /** What is open over it, that a notebook has to get past which goes back into it. */
  over: Spread | null;
  /** Shut at once, with a notebook still in the hand. */
  gone: boolean;
}

/** The hand that a notebook is in, on its way to or coming from. */
interface Hand {
  at: Pose;
  /** 0 in its place, 1 in the hand. */
  share: number;
  way: 1 | 0 | -1;
  out: boolean;
  arrive: () => void;
  taken: TakenNotebook;
  /** Since it arrived, s. */
  time: number;
  /** Clear of all that was around it. */
  lift: () => void;
  /** Where it was in the last picture. */
  before: Vector3 | null;
}

/** A notebook outside its folder. */
interface Loose {
  note: Note;
  spread: Spread;
  /** Place in the folder. */
  k: number;
  size: BookSize;
  /** 0 in the folder, 1 out of it. */
  risen: number;
  /** Pointed at. */
  wanted: boolean;
  /** 0 in its place, 1 drawn up under the pointer. */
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
const rest = pose();
const home = pose();
const spare = pose();
/** Of the notebook before another. */
const ahead = pose();
const UPRIGHT = pose();
const RIGHT = new Vector3(1, 0, 0);
const spot: Spot = { x: 0, y: 0, z: 0, roll: 0, lean: 0 };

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
   * Has the desk in it: see `CabinetSceneOptions.desk`. It stands behind the reader who looks at the cabinets, and is
   * moved only when those are arranged anew.
   */
  readonly table = new Group();
  /** The place of the open folder in the air, and the light it wants. Brought up to date by `update`. */
  readonly hanging: Hanging = {
    share: 0,
    pose: pose(),
    size: { width: 2 * FOLDER.back, height: FOLDER.width },
    light: { from: new Vector3(), to: new Vector3() },
  };
  private given = 0;

  private current!: Filing;
  private readonly seats = new Seats();
  private offers: {
    notes: boolean;
    drawers: boolean;
    names: boolean;
    icons: boolean;
    menus: boolean;
  };
  private view: FolderView;
  private readonly newNote: string;
  private readonly blank = blankNote();
  private readonly folderLight: FolderLight | null = null;
  /** 0 to 1: how far the light has gone over to the open folder, and what is left to the room at the moment. */
  private readonly hush = new Spring(0);
  private quiet = 0;
  private dimmed = false;
  private lampFrom: Vector3 | null = null;
  /** The open folder is elsewhere for another picture, without a way between, so its lamp must be too. */
  private refitted = false;
  private readonly lampTo = new Vector3();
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
  /** What is pointed at in a pile is to be laid on top. */
  private sliding = false;
  /** The folder that is to be opened once it is shut. */
  private again: string | null = null;
  /** Ids of the notebooks on top of piles that have been shuffled, by the id of their folder. */
  private readonly shuffled = new Map<string, string[]>();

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
      icons: options.canSetIcons ?? false,
      menus: options.hasMenus ?? false,
    };
    this.view = options.folderView ?? 'contents';
    this.newNote = options.newNote ?? 'New note…';
    this.quality = QUALITY[quality];
    this.print = PRINT[quality];
    this.viewport = options.viewport ?? { width: 960, height: 600 };
    this.reducedMotion = this.preference?.matches ?? false;
    this.preference?.addEventListener('change', this.onPreference);
    this.renewIcon = options.renewIcon;

    this.pictures = new PictureBox(options.artwork, options.renewIcon);
    this.fronts = new Fronts(this.print.front, this.print.fronts, this.pictures);
    this.loose = new Notebooks(LOOSE_ONES, false);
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
    // Drawn after all that stands before it, for no light to be worked out that nobody sees.
    this.setting.renderOrder = 1;
    this.object.add(this.setting, this.lights, this.loose);
    if (this.atmosphere) this.object.add(this.atmosphere);
    if (options.desk) this.table.add(options.desk);
    else this.object.add((this.folderLight = new FolderLight()));
    this.object.add(this.table);
    this.know(options.books);
    this.file(options.filing);
    this.furnish();

    const lettered = new Promise<void>((resolve) => (this.onLettered = resolve));
    const fonts = Promise.all([loadFonts(CABINET_FONTS), loadHand()]);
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

  /** An open folder is put away and opened again in the other way. */
  set folderView(view: FolderView) {
    if (view === this.view) return;
    this.view = view;
    this.changed = true;
    for (const { contents } of this.pulls) contents.arrange(this.inFolder);
    const { opened } = this;
    if (opened === null) return;
    this.open(null);
    this.again = opened;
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

  get canSetIcons(): boolean {
    return this.offers.icons;
  }

  set canSetIcons(can: boolean) {
    this.offer({ icons: can });
    // The card that is being written on gets a place for one.
    if (this.draft) this.written?.write(this.draft);
  }

  get hasMenus(): boolean {
    return this.offers.menus;
  }

  set hasMenus(has: boolean) {
    this.offer({ menus: has });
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
    const lists = this.spreads.reduce((sum, { laid }) => sum + (laid?.page.bytes ?? 0), 0);
    return {
      drawers: this.current.drawers.length,
      notes: this.notes.size,
      cabinets: this.plan.cabinets,
      loose: this.loose.count,
      textureBytes: this.fronts.bytes + tabs + lists + (this.labelSheet?.bytes ?? 0),
    };
  }

  /** Surroundings as the notebooks see them. A `BookObject` in the same light should use this environment. */
  get environment(): Texture | null {
    return this.reflections?.texture ?? null;
  }

  get environmentIntensity(): number {
    return this.lights.environmentIntensity * MathUtils.lerp(1, QUIET.environment, this.quiet);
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
    this.fill(filing, books, false);
  }

  /** @param anew builds everything, even if it is as it was */
  private fill(filing: Filing, books: readonly ShelfBook[], anew: boolean): void {
    const { openDrawer, opened } = this;
    const label = this.openLabel;
    const held = this.spreads.flatMap(({ sheets }) => sheets).find(({ hand }) => hand?.out);
    const directly = held?.spread.direct ?? false;
    for (const spread of this.spreads) this.remember(spread);
    const hand = held?.hand ?? null;
    this.hover(null);
    const { drawers: former } = this.current;
    const isSame = this.know(books);
    this.file(filing);
    if (!anew && isSame && this.relabel(former)) return;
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
        ? directly
          ? (filed ?? plan.folders[0])
          : undefined
        : filed && !holds(plan, opened, its!)
          ? filed
          : (plan.folders.find(({ id }) => id === opened) ??
            plan.folders.find((each) => each.label === label));
    if (!folder) return;
    if (directly) this.spill(folder.id, its!);
    else this.open(folder.id, { immediate: true });
    if (!held) return;
    // What is in the hand stays there. A note that the filing does not know of yet has the place of the blank one.
    const again = this.looseOf(held.note.book.id) ?? this.looseOf(BLANK_NOTE);
    if (!again) return;
    again.note = held.note;
    again.size = held.size;
    this.bring(again);
    again.hand = hand;
    again.visible = held.visible;
  }

  /** Chooses cabinets of a height that suits the picture. Returns true if they are not what they were. */
  fit(viewport: Viewport): boolean {
    const { cabinets, rows } = this.plan;
    this.viewport = viewport;
    this.refitted = true;
    const plan = planCabinets(this.current.drawers.length, viewport, this.spareDrawers);
    if (plan.cabinets === cabinets && plan.rows === rows) {
      this.table.position.copy(tableAt(plan, viewport));
      for (const { laid } of this.spreads) laid?.arrange(listIn(viewport));
      this.changed = true;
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

  private get spread(): Spread | undefined {
    return this.spreads.find(({ open, direct }) => open && !direct);
  }

  /** @internal The view of the open folder. */
  folderLook(viewport: Viewport): View | null {
    const { spread } = this;
    if (!spread) return null;
    return spread.laid
      ? hangingView(hangingAt(this.plan.slots[spread.pull.index]!, viewport), viewport)
      : flickView(spread.frame, viewport);
  }

  /** @internal 0 to 1: how much more than usual a folder on its way takes up of the picture, a little ahead of time. */
  get passing(): number {
    const [first] = this.spreads.flatMap(({ laid, open, gone }) =>
      laid && !gone && laid.share < 1 && laid.share > 0
        ? [during(laid.share, open ? OPENING : SHUTTING)]
        : [],
    );
    return first === undefined ? 0 : 4 * first * (1 - first);
  }

  /** @internal How far the open folder can be gone through: down its list in cm, or by the number of notebooks. */
  get folderReach(): number {
    const { spread } = this;
    if (!spread) return 0;
    return spread.laid ? spread.laid.page.overflow : Math.max(0, spread.sheets.length - 1);
  }

  /** @internal Goes through the open folder, up to `folderReach`. */
  leaf(to: number): void {
    const { spread } = this;
    if (spread?.laid) spread.laid.page.scroll = to;
    else if (spread && this.isSettled(spread) && !spread.sheets.some(({ hand }) => hand))
      spread.focus.goal = to;
  }

  /** @internal Where to `leaf` to so that a notebook is in view, coming from somewhere else. */
  leafTo(target: CabinetTarget, from: number): number {
    const { spread } = this;
    const its = spread?.sheets.find(({ note }) => isOf(target, note));
    if (!its) return from;
    return spread!.laid ? spread!.laid.page.reveal(its.k, from) : its.k;
  }

  /** @internal Whether a notebook of the open folder can be told from others now. */
  shows(target: CabinetTarget): boolean {
    const { spread } = this;
    const its = spread?.sheets.find(({ note }) => isOf(target, note));
    if (!its) return false;
    if (spread!.laid) return spread!.laid.page.inView.includes(its.k);
    const [from, to] = flickRange(spread!.sheets.length, spread!.focus.goal);
    return its.k >= from && its.k < to;
  }

  /** @internal Whether a ray meets the list of the open folder. */
  onList(raycaster: Raycaster): boolean {
    return this.spread?.laid?.pick(raycaster.ray) !== undefined;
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
    for (const spread of this.spreads) {
      const { pull, sheets, folderId, open, laid, direct } = spread;
      if (!open && !direct) continue;
      const where = { drawerId: pull.plan.id, folderId };
      const line = laid?.pick(raycaster.ray);
      if (line) {
        const its = line.entry === null ? undefined : sheets[line.entry];
        offer(line.distance, its ? targetOf(its.note, where) : { kind: 'folder', ...where });
      }
      for (const each of sheets) {
        const { note, visible, risen, hand, drawn } = each;
        if (!visible || risen < 0.3 || !this.isOut(each)) continue;
        // Where it is while nobody points at it, and also where it is drawn up to. So nothing slips from under the
        // pointer, or comes under it, by moving.
        let distance = strike(ray, each.pose, each.size);
        if (!laid && !hand && drawn.value) {
          spotPose(
            flickSpot(each.k, spread.focus.value, 0, spot),
            spread.frame,
            each.size.height,
            rest,
          );
          distance = Math.min(distance, strike(ray, rest, each.size));
        } else if (laid?.isOpen && !hand && laid.pile.moving !== null)
          distance = strike(ray, laid.homeOf(each.k, each.size.height, rest), each.size);
        offer(distance, targetOf(note, where));
      }
      if (laid?.isOpen) offer(laid.strike(ray), { kind: 'folder', ...where });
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

  /**
   * Eases what is pointed at out a little, and lets the last one back. A string is the id of a note.
   *
   * @param slide whether a notebook in a pile is to be drawn out of it and laid on top
   */
  hover(what: CabinetTarget | string | null, slide = true): void {
    const target = typeof what === 'string' ? this.targetOf(what) : what;
    this.sliding = slide;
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
        const { spread, k, size } = loose;
        if (spread.laid) return this.object.localToWorld(spread.laid.headOf(at));
        // Above where it is drawn up to.
        const place = Math.max(spread.focus.goal, k - BEHIND);
        spotPose(flickSpot(k, place, 1, spot), spread.frame, size.height, rest);
        at.set(0, size.height + 0.6, 0)
          .applyQuaternion(rest.quaternion)
          .add(rest.position);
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
    for (const spread of this.spreads) if (spread.pull.index !== index) spread.leaves = true;
    let pull = this.pulls.find((each) => each.index === index);
    if (!pull) {
      const plan = this.current.drawers[index]!;
      const contents = this.furnishDrawer();
      contents.fill(plan, this.inFolder);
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

  /** Opens a folder of the open drawer, in the chosen way, or puts it back. */
  open(folderId: string | null, options: { immediate?: boolean } = {}): void {
    const pull = this.pulls.find(({ runner }) => runner.isOut);
    const folder = pull?.contents.indexOf(folderId) ?? null;
    const id = folder === null ? null : folderId;
    this.again = null;
    if (id === this.opened && !options.immediate) return;
    this.opened = id;
    this.changed = true;
    for (const spread of [...this.spreads]) {
      if (spread.pull === pull && spread.folderId === id && !spread.direct) continue;
      if (spread.open) this.dismiss(spread);
      const held = spread.sheets.some(({ hand }) => hand?.out && hand.share === 1);
      if (options.immediate || (held && id !== null && spread.direct && spread.pull === pull))
        this.vanish(spread);
      else if (id !== null) spread.leaves = true;
    }
    if (!pull || folder === null || id === null) {
      // Notebooks that are out find their folder where it was.
      if (pull && !this.spreads.some((each) => each.pull === pull)) pull.contents.part(null);
      return;
    }
    let spread = this.spreads.find(
      (each) => each.pull === pull && each.folderId === id && !each.direct,
    );
    if (!spread) this.spreads.push((spread = this.unfold(pull, folder)));
    spread.open = true;
    spread.leaves = spread.gone = false;
    // While others are out the thumb stays where it is, so that they find their way back.
    const alone = this.spreads.every((each) => each === spread || each.pull !== pull || each.gone);
    if (alone) pull.contents.part(folder);
    if (!spread.laid) this.layOut(spread);
    if (options.immediate) {
      pull.contents.snap();
      if (spread.laid) spread.laid.share = 1;
      Object.assign(spread, { way: 1, wish: 1, wait: 0 });
      this.setClock(spread, spread.departures.end);
    }
    this.place(spread);
    this.wantFronts();
    if (!options.immediate) this.dispatchEvent({ type: 'motion', kind: 'folder', strength: 0.5 });
  }

  /** What is to be known of a folder that is opened. */
  private unfold(pull: Pull, folder: number, direct = false): Spread {
    const plan = pull.plan.folders[folder]!;
    const notes = this.notesOf(plan.bookIds);
    const { contents } = pull;
    const spread: Spread = {
      pull,
      folder,
      folderId: plan.id,
      open: true,
      laid: null,
      direct,
      frame: pose(),
      focus: new Spring(0),
      sheets: [],
      clock: 0,
      way: 0,
      wish: 1,
      // Until it is arranged with others.
      wait: Infinity,
      departures: { starts: [], seen: 0, end: 0, rate: 1, ways: [] },
      leaves: false,
      over: null,
      gone: false,
    };
    spread.sheets = notes.map((note, k) => ({
      note,
      spread,
      k,
      size: sizeOf(note),
      risen: 0,
      wanted: false,
      drawn: new Spring(0),
      hand: null,
      visible: true,
      ink: 0,
      pose: pose(),
    }));
    if (direct || this.view === 'flick') {
      contents.empty(folder, true);
      return spread;
    }
    const dates = writeDates(notes.map(({ book }) => book.date));
    const shuffled = this.shuffled.get(plan.id) ?? [];
    const laid = new LaidFolder({
      card: this.card,
      cardShadow: this.cardShadow,
      paper: this.paper,
      color: new Color(plan.color),
      tab: contents.stickerOf(folder),
      traits: contents.traitsOf(folder),
      heading: { title: pull.plan.title, label: plan.label },
      entries: notes.map(({ book }, k) =>
        book.id === BLANK_NOTE
          ? { id: book.id, title: this.newNote, date: '', blank: true }
          : { id: book.id, title: book.title, date: dates[k]! },
      ),
      sizes: notes.map(sizeOf),
      first: shuffled.map((id) => notes.findIndex(({ book }) => book.id === id)),
      list: listIn(this.viewport),
      resolution: this.print.list,
    });
    spread.laid = laid;
    contents.lift(folder, true);
    this.object.add(laid);
    this.relight();
    return spread;
  }

  /** Lets one notebook out of its folder in the open drawer, which stays shut. */
  private spill(folderId: string, bookId: string): Loose | undefined {
    const pull = this.pulls.find(({ runner }) => runner.isOut);
    const folder = pull?.contents.indexOf(folderId) ?? null;
    if (!pull || folder === null) return undefined;
    const spread = this.unfold(pull, folder, true);
    const its = spread.sheets.find(({ note }) => note.book.id === bookId) ?? spread.sheets.at(-1);
    spread.sheets = spread.sheets.filter((each) => each === its || each.k < PLACES);
    pull.contents.part(folder);
    this.spreads.push(spread);
    this.wantFronts();
    return its;
  }

  /**
   * Takes a notebook out of its folder, which is opened if need be, and brings it to the hand.
   *
   * @param to where to hold it, in world space and a standing book's axes (see `Pose` in `@turner/shelf`)
   * @param immediate it is there in the next frame
   * @param direct straight out of the open drawer, without opening the folder
   */
  take(
    bookId: string,
    options: { to: Pose; drawerId?: string; immediate?: boolean; direct?: boolean },
  ): TakenNotebook {
    const place = this.placeOf(bookId, options.drawerId);
    if (!place) throw new Error(`No note "${bookId}" in the cabinet`);
    const immediate = options.immediate ?? false;
    this.pull(place.drawerId, { immediate });
    if (options.direct && this.opened === null) {
      if (!this.looseOf(bookId)) this.spill(place.folderId, bookId);
    } else this.open(place.folderId, { immediate });
    const loose = this.looseOf(bookId);
    if (!loose) throw new Error(`No note "${bookId}" in the open folder`);
    if (loose.hand?.out) return loose.hand.taken;
    loose.hand?.arrive();
    this.hover(null);
    const { note } = loose;
    let arrive = () => {};
    let lift = () => {};
    const settled = new Promise<void>((resolve) => (arrive = resolve));
    const lifted = new Promise<void>((resolve) => (lift = resolve));
    const taken: TakenNotebook = {
      book: note.book,
      size: sizeOf(note),
      drawerId: place.drawerId,
      position: new Vector3(),
      quaternion: new Quaternion(),
      velocity: new Vector3(),
      binding: 'coil',
      dimensions: note.dimensions,
      color: note.design.plastic,
      settled,
      lifted,
      place: () => this.placeAmong(taken),
      artwork: async () => {
        // It may be another note by now, or have another title.
        const its = taken.book === note.book ? note : (this.notes.get(taken.book.id) ?? note);
        const pictures = (await this.pictures.of(its.book)) ?? {};
        return composeNotebook(its, pictures, this.quality.coverPixelsPerCm);
      },
      release: () => {
        loose.visible = false;
        this.changed = true;
        this.draw();
      },
    };
    const share = immediate ? 1 : (loose.hand?.share ?? 0);
    const at = this.toLocal(options.to);
    const way = immediate ? 0 : (loose.hand?.way ?? 0);
    loose.hand = { at, share, way, out: true, arrive, taken, time: 0, lift, before: null };
    loose.visible = true;
    if (immediate) this.bring(loose);
    this.changed = true;
    this.place(loose.spread);
    this.pose(loose);
    this.wantFronts();
    if (immediate) {
      lift();
      arrive();
    }
    this.dispatchEvent({ type: 'take', book: note.book });
    return taken;
  }

  /**
   * Returns a notebook to its folder, or to its place among the others if that is open.
   *
   * @param from where it is now, if no longer where it was taken to; axes as those of `TakenNotebook`
   * @param landed it has been brought to its place in the open folder already: on the pile, or among those that are flicked through
   */
  async putBack(bookId: string, options: { from?: Pose; landed?: boolean } = {}): Promise<void> {
    const loose = this.inHand(bookId);
    if (!loose?.hand) return;
    const { hand, note } = loose;
    const { laid, open, gone, direct, over } = loose.spread;
    const isReady = laid ? laid.isOpen : open && !direct && !over && this.isSettled(loose.spread);
    if (options.landed && isReady && !gone) {
      if (laid && laid.pile.ranks[0] !== loose.k) laid.pile.put(loose.k);
      if (laid && !this.reducedMotion) laid.float.land();
      hand.arrive();
      loose.hand = null;
      loose.visible = true;
      this.changed = true;
      this.wantFronts();
      this.draw();
      this.dispatchEvent({ type: 'putback', book: note.book });
      return;
    }
    if (options.from) {
      copyPose(this.toLocal(fromReader(options.from, sizeOf(note))), hand.at);
      hand.share = 1;
      hand.way = 0;
    }
    hand.arrive();
    hand.out = false;
    loose.visible = true;
    this.changed = true;
    this.wantFronts();
    await new Promise<void>((resolve) => (hand.arrive = resolve));
    if (!loose.hand) this.dispatchEvent({ type: 'putback', book: note.book });
  }

  /** @internal See `CabinetBrowser.adopt`. A note that is known already may have changed. */
  adopt(bookId: string, book: ShelfBook): void {
    const loose = this.inHand(bookId);
    if (!loose?.hand) return;
    const former = this.notes.get(book.id);
    const known = former && JSON.stringify(former.book) === JSON.stringify(book) && former;
    if (former && !known) this.pictures.forget(book.id);
    loose.note = known || describe(book);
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

  /** @internal Whether a ray meets the icon of the card that is being written on, or the place for one. */
  onIcon(raycaster: Raycaster): boolean {
    const card = this.draft && this.cardOf({ ...this.draft, slot: this.christened });
    if (!card || !this.offers.icons) return false;
    const { left, right, top, bottom } = this.iconOf(this.draft!.drawerId);
    const ray = raycaster.ray.clone().applyMatrix4(matrix.copy(this.object.matrixWorld).invert());
    const at = ray.at((card.z - ray.origin.z) / ray.direction.z, new Vector3()).sub(card);
    return at.x > left && at.x < right && at.y > bottom && at.y < top;
  }

  /** @internal Where the icon of a drawer is, from the middle of its card, cm. */
  iconOf(drawerId: string | null): { left: number; right: number; top: number; bottom: number } {
    const draft = this.draft?.drawerId === drawerId ? this.draft : null;
    const drawer = this.current.drawers.find(({ id }) => id === drawerId);
    const { left, top, size } = iconOn((draft?.color ?? drawer?.color) !== undefined);
    const unit = CARD.height / 100;
    const [x, y] = [left * unit - CARD.width / 2, CARD.height / 2 - top * unit];
    return { left: x, right: x + size * unit, top: y, bottom: y - size * unit };
  }

  /** @internal Whether it can be asked what may be done with a drawer. */
  hasMenu(drawerId: string): boolean {
    return this.offers.menus && drawerId !== UNFILED_DRAWER && this.indexOf(drawerId) >= 0;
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
    if (this.light(step)) changed = true;
    if (this.loaded && this.letter(renderer)) changed = true;
    if (this.write(step, renderer)) changed = true;
    if (this.loaded)
      for (const { laid } of this.spreads) if (laid?.update(step, renderer)) changed = true;
    if (this.advance(step)) changed = true;
    if (this.changed) changed = true;
    this.changed = false;

    this.object.updateMatrixWorld();
    this.look(camera);
    if (!this.stirred.isEmpty())
      this.lights.refresh(this.stirred.applyMatrix4(this.object.matrixWorld));
    this.stirred.makeEmpty();
    if (this.lights.follow(this.focus, this.outward, this.radius, step)) changed = true;
    this.dim();
    if (changed) this.folderLight?.refresh();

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
    this.folderLight?.dispose();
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
    this.fill(
      this.current,
      [...this.notes.values()].map(({ book }) => book),
      true,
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
    if (this.offers.notes) notes.push(this.blank);
    return notes;
  }

  /**
   * Letters only the cards that say something else, if nothing but that has changed in the filing. Returns false if
   * there is more to it.
   */
  private relabel(former: readonly DrawerPlan[]): boolean {
    const { drawers } = this.current;
    if (drawers.length !== former.length) return false;
    const inside = ({ id, folders, count }: DrawerPlan) => JSON.stringify([id, folders, count]);
    const face = ({ title, icon, color }: DrawerPlan) => JSON.stringify([title, icon, color]);
    if (drawers.some((drawer, i) => inside(drawer) !== inside(former[i]!))) return false;
    // The list of an open folder has the title of its drawer.
    const isOpen = (id: string) => this.spreads.some(({ pull }) => pull.plan.id === id);
    const changed = drawers.filter((drawer, i) => face(drawer) !== face(former[i]!));
    if (changed.some(({ id, title }) => isOpen(id) && title !== former[this.indexOf(id)]!.title))
      return false;
    for (const pull of this.pulls) pull.plan = drawers[pull.index]!;
    for (const drawer of changed) {
      this.unlabelled.push(this.indexOf(drawer.id));
      void this.fetchIcon(drawer);
    }
    this.changed = true;
    return true;
  }

  /** Returns whether these are the same notes as before. */
  private know(books: readonly ShelfBook[]): boolean {
    const before = new Map(this.notes);
    let isSame = before.size === books.length;
    this.notes.clear();
    for (const book of books) {
      const known = before.get(book.id);
      const same = known && JSON.stringify(known.book) === JSON.stringify(book);
      if (known && !same) this.pictures.forget(book.id);
      if (!same) isSame = false;
      this.notes.set(book.id, same ? known : describe(book));
    }
    return isSame;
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
      ...this.spreads.flatMap(({ laid }) => laid?.page.material ?? []),
      ...this.setting.materials,
      ...this.allContents().flatMap(({ materials }) => materials),
    ];
  }

  /** Has the light go over to the open folder, or back to the room. Returns true if anything of it has changed. */
  private light(dt: number): boolean {
    const { hush, hanging, folderLight } = this;
    const its = this.spreads.findLast(({ laid, open, gone }) => laid && open && !gone);
    hush.goal = its && its.pull.runner.x > ROOM * TRAVEL ? 1 : 0;
    let changed = false;
    if (hush.value !== hush.goal || hush.velocity) {
      if (its?.laid?.share === 1 && !this.lampFrom) hush.snap();
      else hush.step(dt, this.reducedMotion ? 3 * HUSH : HUSH);
      if (Math.abs(hush.value - hush.goal) < 0.002 && Math.abs(hush.velocity) < 0.01) hush.snap();
      changed = true;
    }
    hanging.share = MathUtils.clamp(hush.value, 0, 1);
    if (its) {
      const plane = hangingAt(this.plan.slots[its.pull.index]!, this.viewport);
      const lamp = LAMP_AT[listIn(this.viewport)];
      const from = v
        .set(lamp.x, lamp.y, lamp.z)
        .applyQuaternion(plane.quaternion)
        .add(plane.position);
      if (this.lampFrom) {
        const ease = this.refitted || hanging.share < 0.02 ? 1 : 1 - Math.exp(-dt * FOLLOW);
        const far = this.lampTo.distanceTo(plane.position);
        if (far) changed = true;
        this.lampFrom.lerp(from, far < 0.05 ? 1 : ease);
        this.lampTo.lerp(plane.position, far < 0.05 ? 1 : ease);
      } else {
        this.lampFrom = from.clone();
        this.lampTo.copy(plane.position);
      }
      copyPose(this.toWorld(plane), hanging.pose);
    } else if (!hanging.share) this.lampFrom = null;
    this.refitted = false;
    if (this.lampFrom) {
      folderLight?.shine(this.lampFrom, this.lampTo, hanging.share);
      this.object.localToWorld(hanging.light.from.copy(this.lampFrom));
      this.object.localToWorld(hanging.light.to.copy(this.lampTo));
    }
    this.clearAir();
    const quiet = hanging.share * (1 - this.given);
    if (quiet !== this.quiet) {
      this.quiet = quiet;
      this.relight();
      changed = true;
    }
    return changed;
  }

  /**
   * 0 to 1: how much of its light the room is given back while a folder hangs in it, as when the reader has gone
   * elsewhere for the time being.
   */
  get awake(): number {
    return this.given;
  }

  set awake(share: number) {
    this.given = MathUtils.clamp(share, 0, 1);
    this.clearAir();
  }

  /** What the reader has gone to, if that stands before the cabinets, in world space. */
  set before(cover: Box3 | undefined) {
    this.atmosphere?.cover.copy(cover ?? NOWHERE);
  }

  /** There are no shafts of light around an open folder, where the sun is dimmed, or where the reader has gone. */
  private clearAir(): void {
    // Gone well before the sun is at its dimmest, as the faintest of them takes as long to draw as the brightest.
    const air = (1 - this.hanging.share) * (1 - this.given);
    if (this.atmosphere) this.atmosphere.shafts = MathUtils.smoothstep(air, 0.3, 1);
  }

  /** Makes the room quieter around an open folder. */
  private dim(): void {
    if (!this.quiet && !this.dimmed) return;
    this.dimmed = this.quiet > 0;
    // From what they are without a folder.
    this.lights.setDusk(this.dusk.value);
    const left = (share: number) => MathUtils.lerp(1, share, this.quiet);
    this.lights.sun.intensity *= left(QUIET.sun);
    this.lights.lamp.intensity *= left(QUIET.lamp);
    for (const light of this.lights.children)
      if (light instanceof HemisphereLight) light.intensity *= left(QUIET.bounce);
  }

  private relight(): void {
    const intensity = this.environmentIntensity;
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
      // The floor goes on behind the desk.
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
      // After folders and notebooks, which hang before it.
      mesh.renderOrder = 1;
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
    const icon = draft.icon ?? drawer?.icon;
    const picture = icon && 'url' in icon ? this.icons.get(icon.url) : undefined;
    return written.update(dt, renderer, drawer, picture, this.offers.icons);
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
      material.envMapIntensity = this.environmentIntensity;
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

  /** Moves everything. Returns true if anything looks different. */
  private advance(dt: number): boolean {
    const slid = this.slide(dt);
    let changed = this.move(dt) || slid;
    // A folder that has just come home is drawn by its drawer from this picture on.
    for (const { contents, index } of this.pulls)
      if (contents.refresh()) {
        this.stirDrawer(this.plan.slots[index]!);
        changed = true;
      }
    return changed;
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
      // And none is drawn out below a folder that still hangs near it.
      const waits = this.spreads.some(({ pull: its, gone, sheets, laid }) => {
        if (gone) return false;
        const hangs = (laid?.share ?? 0) > CLEAR;
        if (its !== pull) return runner.isOut && hangs && this.areNear(its, pull);
        return (
          !runner.isOut && (hangs || sheets.some(({ risen, hand }) => risen > LOOSE || hand?.share))
        );
      });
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

  /** Whether a folder over one drawer may touch the other. */
  private areNear(one: Pull, other: Pull): boolean {
    const [a, b] = [this.plan.slots[one.index]!, this.plan.slots[other.index]!];
    return Math.abs(a.cabinet - b.cabinet) < 2;
  }

  /** Notebooks of a folder from the front, as they were left. */
  private readonly inFolder = ({ id, bookIds }: FolderPlan): Note[] => {
    const notes = this.notesOf(bookIds);
    if (this.view === 'flick') return notes;
    const first = this.shuffled
      .get(id)
      ?.flatMap((each) => notes.find(({ book }) => book.id === each) ?? []);
    return [...new Set([...(first ?? []), ...notes])];
  };

  /** Remembers what was on top of a pile. */
  private remember({ laid, folderId, sheets, pull }: Spread): void {
    if (!laid) return;
    this.shuffled.set(
      folderId,
      laid.pile.ranks.slice(0, SHOWN).map((k) => sheets[k]!.note.book.id),
    );
    pull.contents.arrange(this.inFolder);
  }

  /** Works out how notebooks come from their folder into the open. */
  private layOut(spread: Spread): void {
    const { pull, folder, sheets, clock, departures: before, focus } = spread;
    const { contents } = pull;
    const slot = this.plan.slots[pull.index]!;
    const frame = (spread.frame = flickFrame(
      slot,
      contents.footOf(folder),
      CABINET.depth + TRAVEL,
    ));
    const away = new Vector3(slot.x, faceFoot(slot.row), CABINET.depth + TRAVEL);
    const between = clock > 0 && clock < before.end;
    spread.departures = departures(
      sheets.slice(0, flickRange(sheets.length, 0)[1]).map(({ size }, k) => {
        const there = spotPose(flickSpot(k, 0, 0, spot), frame, size.height, pose());
        if (k >= PLACES)
          return { home: this.coverOf(spread, k, there, pose()), there, size, follows: true };
        const home = contents.homeOf(folder, pose(), true);
        home.position.add(away);
        return { home, there, size };
      }),
      frame,
      between ? before : undefined,
    );
    if (!before.end) focus.snap(0);
    this.setClock(spread, before.end ? (clock / before.end) * spread.departures.end : 0);
    this.changed = true;
  }

  private setClock(spread: Spread, clock: number): void {
    const { starts, end } = spread.departures;
    spread.clock = Math.min(end, Math.max(0, clock));
    for (const each of spread.sheets) {
      // Those far behind come and go with the last that can be seen from the start.
      const start = starts[each.k] ?? starts.at(-1) ?? Infinity;
      each.risen = Math.min(1, Math.max(0, (spread.clock - start) / FLIGHT));
      // Not a rounding error short of it.
      if (spread.clock === end) each.risen = 1;
    }
  }

  /** Sends the notebooks of a folder back into it. */
  private dismiss(spread: Spread): void {
    spread.open = false;
    for (const each of spread.sheets) each.wanted = false;
  }

  /** Puts the notebooks of a folder back at once, but for one that is in the hand. */
  private vanish(spread: Spread): void {
    this.setClock(spread, 0);
    if (spread.laid) spread.laid.share = 0;
    if (spread.sheets.some(({ hand }) => hand)) spread.gone = true;
    else this.close(spread);
  }

  /** Ends the opening of a folder, wherever its notebooks are. */
  private close(spread: Spread): void {
    this.spreads.splice(this.spreads.indexOf(spread), 1);
    this.remember(spread);
    if (spread.laid) spread.pull.contents.lift(spread.folder, false);
    else spread.pull.contents.empty(spread.folder, false);
    spread.laid?.dispose();
    for (const { hand } of spread.sheets) hand?.arrive();
    const { pull, open } = spread;
    if (!open && !this.spreads.some((each) => each.pull === pull)) pull.contents.part(null);
    // What had to wait for a place in the sheet has it now.
    this.wantFronts();
    this.changed = true;
    const { again } = this;
    if (again !== null && !this.spreads.length) this.open(again);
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

  /** Has what is out and in view painted. What is on its way back keeps its place until it is home. */
  private wantFronts(): void {
    const seen = (spread: Spread): Note[] => {
      const { sheets, laid, focus } = spread;
      const held = sheets.filter(({ hand }) => hand);
      const near = laid
        ? [...laid.pile.shown, ...(spread.open ? laid.page.inView : [])].map((k) => sheets[k]!)
        : sheets
            .filter(({ k }) => k > focus.goal - 6 && k <= focus.goal + BEHIND)
            .sort((a, b) => Math.abs(a.k - focus.goal) - Math.abs(b.k - focus.goal));
      return [...new Set([...held, ...near])].map(({ note }) => note);
    };
    const out = [...this.spreads].sort((a, b) => Number(a.open) - Number(b.open)).flatMap(seen);
    if (out.length) this.fronts.want(out);
  }

  /** Has the notebooks of a folder painted before it is opened. */
  private prepare(drawerId: string, folderId: string): void {
    const drawer = this.current.drawers.find(({ id }) => id === drawerId);
    const folder = drawer?.folders.find(({ id }) => id === folderId);
    if (folder) this.fronts.want(this.inFolder(folder).slice(0, SHOWN));
  }

  /** How much faster than usual everything moves. */
  private get pace(): number {
    return this.reducedMotion ? 3 : 1;
  }

  /** Moves folders into the air and notebooks to the hand, and draws them. */
  private move(dt: number): boolean {
    if (!this.spreads.length) {
      if (!this.loose.count) return false;
      this.loose.count = 0;
      return true;
    }
    let moving = false;
    const time = dt * this.pace;
    for (const pull of this.pulls) this.arrange(pull);
    for (const spread of [...this.spreads]) {
      const { pull, sheets, gone, laid, direct } = spread;
      // What moves with the drawer moves with it.
      if (!pull.runner.atRest) moving = true;
      if (!gone && laid && this.carryFolder(spread, laid, time)) moving = true;
      if (!gone && !laid && !direct && this.run(spread, time)) moving = true;
      for (const each of sheets) {
        const { drawn, hand } = each;
        drawn.goal =
          !laid && !direct && each.wanted && spread.open && this.isSettled(spread) ? 1 : 0;
        if (drawn.value !== drawn.goal || drawn.velocity) {
          drawn.step(time, 14);
          if (Math.abs(drawn.value - drawn.goal) < 0.003 && Math.abs(drawn.velocity) < 0.02)
            drawn.snap();
          moving = true;
        }
        if (each.ink < 1 && this.fronts.find(each.note.book.id)) {
          // Printed at once while nobody can see it, or else quickly.
          each.ink = this.isOut(each) && each.risen > 0.25 ? Math.min(1, each.ink + dt * 5) : 1;
          moving = true;
        }
        if (hand && this.reach(each, hand, time)) moving = true;
      }
      const home = laid ? laid.share === 0 : direct || spread.clock === 0;
      if ((spread.open && !direct) || !home || sheets.some(({ hand }) => hand)) continue;
      this.close(spread);
      moving = true;
    }
    if (!moving && !this.changed) return false;
    if (moving) this.wantFronts();
    this.draw();
    for (const { sheets } of this.spreads)
      for (const { hand } of sheets) {
        if (!hand) continue;
        const { position, velocity } = hand.taken;
        if (hand.before && dt > 0) velocity.copy(position).sub(hand.before).divideScalar(dt);
        hand.before = (hand.before ?? new Vector3()).copy(position);
      }
    return true;
  }

  /** Whether the notebooks of a folder are where the reader can choose among them. */
  private isSettled({ laid, clock, departures: { end }, pull, direct }: Spread): boolean {
    if (direct) return pull.runner.x > ROOM * TRAVEL;
    return laid ? laid.isOpen : clock === end;
  }

  /** Whether a notebook is drawn at all. */
  private isOut({ spread, k, risen, hand }: Loose): boolean {
    if (hand?.share || (hand && spread.gone)) return true;
    if (spread.laid) return spread.laid.shows(k);
    // The others wait behind the one before them.
    if (k >= PLACES && risen <= spread.departures.seen) return false;
    const [from, to] = flickRange(spread.sheets.length, spread.focus.value);
    return k >= from && k < to;
  }

  /** Takes a folder out of its drawer and back, and sees to its pile. Returns true if anything moves. */
  private carryFolder(spread: Spread, laid: LaidFolder, dt: number): boolean {
    const { sheets, pull, open } = spread;
    const { pile } = laid;
    const hands = sheets.filter(({ hand }) => hand);
    const wanted = hands.find(({ hand }) => hand!.out && !hand!.share);
    const back = Math.max(
      0,
      ...hands.filter((each) => each !== wanted).map(({ hand }) => hand!.share),
    );
    let moving = false;
    const pointed =
      open && !hands.length && this.sliding ? sheets.find((each) => each.wanted) : undefined;
    if (laid.isOpen) {
      if (wanted) pile.want(back < NEAR.pile ? wanted.k : null, true);
      else {
        const marked = open && !hands.length ? sheets.find((each) => each.wanted) : undefined;
        laid.page.mark(marked?.k ?? null);
        pile.want(pointed?.k ?? null);
      }
      const before = pile.moving;
      const depth = pointed ? pile.ranks.indexOf(pointed.k) : 0;
      // One that has left while it was still coming over the pile does not hold itself up.
      const held = hands.some(
        (each) => each !== wanted && each.k !== pile.moving && each.hand!.share > 0.05,
      );
      moving = pile.step(dt, 1, held);
      if (pointed && pile.moving === pointed.k && before !== pointed.k)
        this.dispatchEvent({
          type: 'motion',
          kind: 'shuffle',
          strength: 0.3 + 0.2 * Math.min(1, depth / SHOWN),
          duration: MOVE / this.pace,
        });
    }
    const isPassed = this.spreads.some(({ over }) => over === spread);
    const goes = open || isPassed || awaited(spread).length > 0;
    // It has to be let out of the drawer, and is put in order before it is shut.
    if (goes ? pull.runner.x <= ROOM * TRAVEL : laid.isOpen && moving) return true;
    if (!goes) laid.page.mark(null);
    const others = this.spreads.filter(
      (each) => each.laid && each !== spread && !each.gone && !isStowed(each),
    );
    // There is room for one above the drawer. The other hurries.
    const hurries = !goes && others.some((each) => each.open);
    if (goes && !laid.share && others.some((each) => each.laid!.share > PASS)) return true;
    // Nor does it come out while one is put into it.
    if (goes && !laid.share && back > 0) return true;
    if (goes && !laid.share && !others.length) pull.contents.part(spread.folder);
    const haste = wanted || hurries ? HASTE : 1;
    const { share } = laid;
    const moves = laid.go(goes, dt * haste, this.reducedMotion);
    if (share > HEARD.folder && laid.share <= HEARD.folder)
      this.dispatchEvent({
        type: 'motion',
        kind: 'folder-home',
        strength: hurries ? 0.7 : 0.5,
        duration: (laid.share * HOME) / haste / this.pace,
      });
    return moves || moving;
  }

  /** Lays one in front or on top without any movement. */
  private bring({ spread, k }: Loose): void {
    if (spread.laid) spread.laid.pile.put(k);
    else if (!spread.direct) spread.focus.snap(k);
  }

  /** Writes down where a folder in the air, or on its way there, is. */
  private place({ laid, pull, folder }: Spread): void {
    if (!laid) return;
    const slot = this.plan.slots[pull.index]!;
    const [x, y, z] = [slot.x, faceFoot(slot.row) + FOOT, CABINET.depth + pull.runner.x];
    const [behind, before] = pull.contents.flapsOf(folder).map((each) => ({
      ...each,
      x,
      y,
      z: z - each.foot,
    }));
    laid.place([behind!, before!], hangingAt(slot, this.viewport));
  }

  /** Writes down where the notebooks outside folders are, for the next picture. */
  private draw(): void {
    let count = 0;
    for (const spread of this.spreads) {
      this.place(spread);
      if (spread.laid && spread.laid.share < 1)
        this.stirred.expandByPoint(spread.laid.frame.position);
      for (const each of spread.sheets) {
        if (!this.isOut(each)) continue;
        this.pose(each);
        // Also where one has been left out, as its shadow goes with it.
        this.stirred.expandByPoint(each.pose.position);
        if (!each.visible || count >= this.loose.capacity) continue;
        this.loose.place(count, each.pose, each.note);
        this.loose.dress(count, each.note);
        const cell = this.fronts.find(each.note.book.id);
        const lit = Math.max(spread.laid?.share ?? 0, smooth(each.hand?.share ?? 0));
        this.loose.print(count, cell ?? NOTHING, cell ? each.ink : 0, SHADE + (1 - SHADE) * lit);
        count++;
      }
    }
    this.loose.count = count;
    if (!this.stirred.isEmpty()) this.stirred.expandByScalar(26);
  }

  /** Lets folders of a drawer open and close, so that their notebooks do not meet. */
  private arrange(pull: Pull): void {
    const { contents } = pull;
    const its = this.spreads.filter(
      (spread) => spread.pull === pull && !spread.gone && !spread.laid && !spread.direct,
    );
    // One that goes home past another folder finds both as they were.
    if (!its.length || its.some(({ over }) => over)) return;
    const settled = (spread: Spread) => spread.wish === wishOf(spread) && spread.wait < Infinity;
    if (its.every(settled)) {
      const [one, another] = its;
      if (one?.open && !another && one.clock === one.departures.end) contents.part(one.folder);
      return;
    }
    // One that comes back from the hand finds the others as they were, and all stand upright before they go.
    for (const spread of its) {
      const { open, sheets, focus } = spread;
      if (open) continue;
      const hands = awaited(spread);
      if (hands.length && its.length > 1) return;
      if (sheets.some(({ hand, drawn }) => !hand && drawn.value > 0.04)) return;
      if (!hands.length && focus.value > 0.01) return;
    }
    if (its.some(({ open }) => open)) {
      const blocked = this.spreads.some(
        (other) =>
          other.pull !== pull &&
          !other.gone &&
          !other.laid &&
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
      this.layOut(spread);
      spread.wish = wishOf(spread);
    }
    pull.haste = arrange(free);
  }

  /** Moves notebooks between a folder and the open, and flicks through them. Returns true if any have moved. */
  private run(spread: Spread, dt: number): boolean {
    const { pull, wish, clock, wait } = spread;
    // All clocks of a drawer keep the same time, as they are arranged by it.
    const isWaited = this.spreads.some(
      (each) => each.pull === pull && each.way > 0 && each.sheets.some(({ hand }) => hand),
    );
    tick(spread, dt * (isWaited ? Math.max(pull.haste, HASTE) : pull.haste));
    this.setClock(spread, spread.clock);
    const { focus, open } = spread;
    const speed = dt > 0 ? (clock - spread.clock) / dt : 0;
    const from = HEARD.notebooks * speed;
    if (speed > 0 && clock > from && spread.clock <= from)
      this.dispatchEvent({
        type: 'motion',
        kind: 'folder-home',
        strength: 0.35,
        duration: spread.clock / speed / this.pace,
      });
    const hands = awaited(spread);
    const wanted = hands.find(({ hand }) => hand!.out && !hand!.share);
    // Nothing is tipped onto one that comes back.
    if (wanted && hands.length === 1) focus.goal = wanted.k;
    else if (!open && !hands.length) focus.goal = 0;
    let flicked = false;
    if (focus.value !== focus.goal || focus.velocity) {
      const before = Math.round(focus.value);
      focus.step(dt, open ? 12 : 16);
      if (Math.abs(focus.value - focus.goal) < 0.002 && Math.abs(focus.velocity) < 0.02)
        focus.snap();
      if (open && Math.round(focus.value) !== before)
        this.dispatchEvent({ type: 'motion', kind: 'riffle', strength: 0.4 });
      flicked = true;
    }
    return flicked || spread.clock !== clock || wait > 0 || wish !== wishOf(spread);
  }

  /** Moves a notebook to the hand or back. Returns false once there is nothing more to see of it. */
  private reach(loose: Loose, hand: Hand, dt: number): boolean {
    if (loose.spread.gone) hand.share = hand.out ? 1 : 0;
    if (hand.out && hand.share === 1) {
      hand.way = 0;
      hand.time += dt;
      hand.lift();
      hand.arrive();
      return loose.visible && !this.reducedMotion;
    }
    hand.time = 0;
    if (!hand.out && hand.share === 1 && !this.isAwaited(loose.spread)) return true;
    if (!loose.spread.gone) {
      const { spread } = loose;
      const others = spread.sheets.some((each) => each !== loose && each.hand);
      if (hand.share > 0 || !hand.out || this.canLeave(loose)) {
        const haste = others ? HASTE : 1;
        const kind = spread.laid ? 'pile' : 'crate';
        const back = spread.over?.laid ? UNDER : RETURN[kind];
        const by = hand.out ? dt / TAKE[kind] : -(dt * haste) / back;
        const floats =
          spread.laid && !spread.over && !this.reducedMotion ? spread.laid.float : null;
        if (hand.out && !hand.share) floats?.land(-0.5);
        hand.way = hand.out ? 1 : -1;
        hand.share = Math.min(1, Math.max(0, hand.share + by));
        if (hand.out && hand.share >= LIFTED[kind]) hand.lift();
        if (!hand.out && !hand.share) floats?.land(0.7);
      }
      if (hand.out && hand.share === 1) hand.arrive();
    }
    if (hand.share === (hand.out ? 1 : 0)) loose.spread.over = null;
    if (!hand.out && hand.share === 0) {
      loose.hand = null;
      hand.arrive();
    }
    return true;
  }

  /** Whether a folder is where one that comes back can be put, and has it come there if there is room. */
  private isAwaited(spread: Spread): boolean {
    if (spread.gone || spread.direct) return true;
    const rivals = this.spreads.filter((each) => each !== spread && each.open && !each.gone);
    if (isStowed(spread)) {
      const rival = rivals.find(({ pull, direct }) => pull === spread.pull && !direct);
      if (rival && !this.isSettled(rival)) return false;
      spread.over = rival ?? null;
      return true;
    }
    if (!rivals.length) spread.leaves = false;
    return this.isSettled(spread);
  }

  /** Whether nothing is in the way of one that is to go to the hand. */
  private canLeave({ spread, k }: Loose): boolean {
    if (!this.isSettled(spread)) return false;
    if (spread.laid) return spread.laid.pile.isFree(k);
    if (spread.direct) return true;
    const back = spread.sheets.some(({ hand }) => hand && !hand.out && hand.share > NEAR.crate);
    return !back && Math.abs(spread.focus.value - k) < 0.02;
  }

  /** Where a notebook that has been taken belongs, in world space and the axes of a `TakenNotebook`. */
  private placeAmong(taken: TakenNotebook): Pose | null {
    const all = this.spreads.flatMap(({ sheets }) => sheets);
    const its = all.find(({ hand }) => hand?.taken === taken) ?? this.looseOf(taken.book.id);
    if (!its || its.spread.gone) return null;
    const { position, quaternion } = toReader(this.toWorld(this.restOf(its).rest), its.size);
    return { position: position.clone(), quaternion: quaternion.clone() };
  }

  /** Where one waits behind the one before it. */
  private coverOf({ frame, sheets, focus }: Spread, k: number, there: Pose, out: Pose): Pose {
    const { position: eye } = standpoint(flickView(frame, this.viewport), pose());
    spotPose(flickSpot(k - 1, focus.value, 0, spot), frame, sheets[k - 1]!.size.height, ahead);
    return cover(there, ahead, eye, out);
  }

  /** Where a notebook is while nobody holds it, the plane of that, and how far it is drawn up before it leaves, cm. */
  private restOf(loose: Loose): { rest: Pose; frame: Pose; up: number } {
    const { spread, k, size, risen, drawn } = loose;
    const { pull, folder, laid, direct, focus } = spread;
    const slot = this.plan.slots[pull.index]!;
    const inDrawer = () => {
      pull.contents.homeOf(folder, home);
      home.position.add(v.set(slot.x, faceFoot(slot.row), CABINET.depth + pull.runner.x));
      return home;
    };
    let { frame } = spread;
    let up = 0;
    if (laid) {
      if (!laid.isOpen) {
        const [behind] = pull.contents.flapsOf(folder);
        laid.flap.quaternion.setFromAxisAngle(RIGHT, -behind.lean);
        laid.flap.position.set(
          slot.x,
          faceFoot(slot.row) + FOOT,
          CABINET.depth + pull.runner.x - behind.foot,
        );
      }
      laid.poseOf(k, inDrawer(), size.height, rest);
      frame = laid.frame;
    } else if (direct) {
      copyPose(inDrawer(), rest);
      // Those that have no place in front are behind the others.
      if (k >= PLACES) rest.position.z -= 1.2;
      frame = UPRIGHT;
      up = DRAWN.folder;
    } else {
      spotPose(flickSpot(k, focus.value, drawn.value, spot), frame, size.height, rest);
      if (risen < 1)
        flightPose(
          k < PLACES ? copyPose(inDrawer(), spare) : this.coverOf(spread, k, rest, spare),
          copyPose(rest, home),
          frame,
          risen,
          rest,
          k < PLACES ? undefined : spread.departures.seen,
        );
      up = DRAWN.crate;
    }
    return { rest, frame, up };
  }

  /** Works out where a notebook is. */
  private pose(loose: Loose): void {
    const { spread, size, hand, pose: out } = loose;
    const { frame, up } = this.restOf(loose);
    const { over } = spread;
    if (hand?.share && over?.laid) {
      const plane = hangingAt(this.plan.slots[over.pull.index]!, this.viewport);
      underPose(plane, farEdge(this.viewport), size.height, hand.at, hand.share, out);
    } else if (hand?.share && over) {
      // Behind the last of those that stand there, and lower, where it cannot be seen.
      const last = Math.min(over.sheets.length, over.focus.value + BEHIND + 1);
      flickSpot(last, over.focus.value, 0, spot).y -= SUNK;
      spotPose(spot, over.frame, size.height, rest);
      handPose(rest, over.frame, DRAWN.crate + SUNK, hand.at, hand.share, out);
    }
    // Into the shut folder it comes from above.
    else if (hand?.share && isStowed(spread))
      handPose(rest, UPRIGHT, DRAWN.folder, hand.at, hand.share, out);
    else if (hand?.share && spread.laid) liftPose(rest, frame, hand.at, hand.share, out);
    else if (hand?.share) handPose(rest, frame, up, hand.at, hand.share, out);
    else copyPose(rest, out);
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

/** Whether the notebooks of a folder belong in the open. One that is held finds them as they were. */
const wishOf = (spread: Spread): 1 | -1 => (spread.open || awaited(spread).length ? 1 : -1);

/** Notebooks of a folder that are in a hand and for which it stays where it is. */
const awaited = ({ leaves, sheets }: Spread): Loose[] =>
  sheets.filter(({ hand }) => hand && (!leaves || (hand.out && hand.share < 1)));

/** Whether a folder is in its drawer with nothing out of it but what is in a hand. */
const isStowed = ({ laid, direct, clock }: Spread): boolean =>
  !direct && (laid ? laid.share === 0 : clock === 0);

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

const targetOf = ({ book }: Note, where: { drawerId: string; folderId: string }): CabinetTarget =>
  book.id === BLANK_NOTE
    ? { kind: 'blank', ...where }
    : { kind: 'notebook', ...where, bookId: book.id };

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
