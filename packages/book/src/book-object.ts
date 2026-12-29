import type { BookDimensions, PageRasterizer } from '@turner/core';
import { isNotebook } from '@turner/cover/notebook-size';
import { SheetGroup, type Side as PaperSide, type SupportSurface } from '@turner/paper';
import {
  type BufferAttribute,
  Box3,
  Color,
  DataTexture,
  FrontSide,
  Group,
  MeshStandardMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type MeshDepthMaterial,
  type Object3DEventMap,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { JacketArt } from './artwork.ts';
import { bindBook, type BookBinding } from './bind.ts';
import { edgeInFlight } from './coil.ts';
import type { NotebookArt } from './coil-binding.ts';
import {
  BLOCK_LEAD,
  BookModel,
  type BookState,
  type CoverSide,
  type Jump,
  type Manner,
} from './book-model.ts';
import { FlyingLeaf, type LeafDetail } from './flying-leaf.ts';
import { LeafBlock } from './leaf-block.ts';
import {
  blockTime,
  leavesIn,
  nextHandful,
  spreadOfPage,
  type Flight,
  type Side,
} from './leaf-ledger.ts';
import {
  DEFAULT_PAPER,
  paperFibres,
  solidShadow,
  leafEdgeTextures,
  PaperMaterial,
  punchedFor,
  shadowMaterial,
} from './materials.ts';
import { PageBlock } from './page-block.ts';
import { MarksMesh, type PageMarks } from './page-marks.ts';
import { PageTextures, type PageTexturesOptions, type Tier } from './page-textures.ts';
import { solvePose, spinePoint, type BookPose } from './pose.ts';
import { StackProfile } from './stack-profile.ts';

/** Something of the book moving through the air. World centimetres and seconds. */
export interface BookMotion {
  kind: 'page' | 'cover';
  /** `lift` and `land` mark the ends of a movement, `move` is sent every frame in between. */
  phase: 'lift' | 'move' | 'land';
  position: Vector3;
  velocity: Vector3;
  /** Leaves carried by the sheet; more than one in a block. */
  leaves: number;
  /** The jump it is part of, or 0. */
  jump: number;
}

/** A page has come down on a stack: the moment it is heard. It may take a little longer to lie flat. */
export interface PageContact {
  /** The same from lift to landing for one sheet in the air. */
  leaf: number;
  side: Side;
  /** From the sheet's recent motion: 0 laid down, 1 turned briskly. */
  strength: number;
  /** Leaves carried by the sheet; more than one in a block. */
  leaves: number;
  /** Middle of the fore-edge, world centimetres. */
  position: Vector3;
  /** The jump it is part of, or 0. */
  jump: number;
}

/** A move of several spreads at once: a block of leaves, or a few single ones, in one gesture. */
export interface BookJump {
  /** Counts from 1. */
  id: number;
  /**
   * `begin` when the first sheet lifts, `land` when the block comes down (the first leaf, if there is no
   * block), `end` when the last leaf has. `cancel` instead, if the reader changes course; the `begin` of
   * the new jump then follows in the same frame.
   */
  phase: 'begin' | 'land' | 'end' | 'cancel';
  from: Side;
  to: Side;
  /** Leaves crossed in all. */
  leaves: number;
  /** Leaves in the thick block; 0 if there are only single leaves. */
  block: number;
  /** Sheets that will be seen to fly. */
  sheets: number;
  /** Seconds from now to `end`, as expected at `begin` and `land`; otherwise 0. */
  duration: number;
  /** Seconds from now to `land`, as expected at `begin`; otherwise 0. */
  landing: number;
  /** At `land`: 0 laid down, 1 turned briskly. */
  strength: number;
  /** World centimetres. */
  position: Vector3;
}

export interface BookEventMap extends Object3DEventMap {
  spreadchange: { state: BookState };
  statechange: { state: BookState };
  /** `motion` is reused between events; copy what you keep. */
  motion: { motion: BookMotion };
  /** Precedes the `land` of the page's motion. `contact` is reused between events. */
  contact: { contact: PageContact };
  /** Moves over several spreads at once. */
  jump: { jump: BookJump };
}

export interface BookObjectOptions {
  /** Those of `notebookDimensions` from `@turner/cover` make a notebook on a plastic coil. */
  dimensions: BookDimensions;
  rasterizer: PageRasterizer;
  cover: JacketArt | NotebookArt;
  /** Made ahead by `bindBook` with the same dimensions and cover. It becomes the book's, which disposes of it. */
  binding?: BookBinding | undefined;
  /** Page at which the closed book will open. Default 0. */
  initialPage?: number;
  /** Lies open at that page from the start. */
  initiallyOpen?: boolean;
  /** Paper colour until the first page is drawn; afterwards the page's own ground is used. */
  paperColor?: string;
  /** Most sheets in the air at once. Default 6. */
  maxSheets?: number;
  textures?: Partial<PageTexturesOptions>;
  /** What will draw the book. Without it, pages that arrive before the first drawing go to the graphics card whole. */
  renderer?: WebGLRenderer;
  /** Angle at which hands hold the open boards up, radians. 0, the default, is a book on a desk. */
  cradle?: number;
}

/** Time constant with which the binding follows the weight of the pages, seconds. */
const POSE_LAG = 0.16;
/** Seconds for which a hand carries a page turned on its own, and one of several turned in a row. */
const TURN_TIME = 0.74;
const RIFFLE_TIME = 0.42;
/** Haste with which pages come down in a riffle, and when another page is already following. */
const RIFFLE_PACE = 2.5;
const FOLLOWED_PACE = 1.7;
/** The last leaf of several may be seen to settle. */
const LAST_TIME = 0.5;
const LAST_PACE = 1.7;
/** The hand on a leaf may be this much further on its way than the whole of the leaf in front. */
const LEAF_LEAD = 0.12;
/** Blocks bound for the same side become one when no further apart than this share of the way. */
const TOGETHER = 0.003;
/** How long such leaves are on their way until they touch, s. */
const RIFFLE_FLIGHT = 0.48;
const LAST_FLIGHT = 0.6;

/**
 * A case-bound book, or a notebook on a coil, that can be opened, shut and paged through. Units are centimetres; the desk is
 * the plane y = 0 of this object, and the closed book or open spread is centred over its origin.
 */
export class BookObject extends Group<BookEventMap> {
  readonly dimensions: BookDimensions;
  /** Extent of the closed book, front cover up, in this object's own space. */
  readonly closedBounds: Box3;
  /** Book-local space as defined by `@turner/core`: the gutter near x = 0. */
  readonly local = new Group();
  /** Set whenever the picture has changed; clear it after rendering. */
  needsRender = true;
  /** @internal */
  readonly model: BookModel;
  /** @internal */
  readonly leftBlock: PageBlock;
  /** @internal */
  readonly rightBlock: PageBlock;
  /** @internal */
  readonly binding: BookBinding;
  /** @internal */
  readonly pose: BookPose;

  private readonly textures: PageTextures;
  private readonly blank: DataTexture;
  private readonly paperColor = new Color();
  private readonly fibres: Texture;
  private readonly edgeMaterial: MeshStandardMaterial;
  /** Within the holes of a notebook, where little light gets. */
  private readonly holeMaterial = new MeshStandardMaterial({ roughness: 1 });
  private readonly solidShadow: MeshDepthMaterial;
  private readonly leafShadow: MeshDepthMaterial;
  private readonly leftPage: PaperMaterial;
  private readonly rightPage: PaperMaterial;

  /** Only in a book that is written in. */
  private marks: { left: MarksMesh; right: MarksMesh; shown: readonly PageMarks[] } | null = null;

  private readonly leaves: FlyingLeaf[] = [];
  private readonly group = new SheetGroup();
  private readonly blocks: LeafBlock[] = [];
  /** Ground for leaves above a block in the air: the stack as it will be with the block on it. */
  private readonly grounds: { side: Side; leaves: number; profile: StackProfile }[] = [];
  /** Leaves in the left-hand stack as the binding sees them, easing toward the true count. */
  private weight: number;
  private weightRate = 0;
  /** Length of the frame being computed, s. */
  private frame = 0;
  private renderer: WebGLRenderer | null = null;
  private readonly motion: BookMotion = {
    kind: 'page',
    phase: 'move',
    position: new Vector3(),
    velocity: new Vector3(),
    leaves: 1,
    jump: 0,
  };
  private readonly contact: PageContact = {
    leaf: 0,
    side: 'left',
    strength: 0,
    leaves: 1,
    position: new Vector3(),
    jump: 0,
  };
  private readonly coverEdge = new Vector3();
  private readonly foreEdge = new Vector3();
  private coverDown = true;
  private readonly maxSheets: number;
  private readonly cradle: number;
  private randomSeed = 1;
  private isFrugal = false;

  constructor(options: BookObjectOptions) {
    super();
    const d = (this.dimensions = options.dimensions);
    if (options.rasterizer.pageCount > d.leafCount * 2) {
      throw new RangeError(
        `${options.rasterizer.pageCount} pages do not fit on ${d.leafCount} leaves`,
      );
    }
    this.maxSheets = options.maxSheets ?? 6;
    this.cradle = options.cradle ?? 0;
    this.renderer = options.renderer ?? null;
    const start = spreadOfPage(options.initialPage ?? 0, d.leafCount);
    this.model = new BookModel(
      d.leafCount,
      {
        onLaunch: (flight, manner) => this.launch(flight, manner),
        onSplit: (whole, part) => this.part(whole, part),
        onJump: (phase, jump) => this.reportJump(phase, jump),
        onStateChange: () => this.dispatchEvent({ type: 'statechange', state: this.state }),
        onSpreadChange: () => {
          this.updateWishes();
          this.dispatchEvent({ type: 'spreadchange', state: this.state });
        },
      },
      start,
      this.maxSheets,
      options.initiallyOpen,
    );
    this.weight = start;

    this.blank = new DataTexture(new Uint8Array(4), 1, 1);
    this.blank.colorSpace = SRGBColorSpace;
    const edge = leafEdgeTextures();
    this.edgeMaterial = new MeshStandardMaterial({
      map: edge.map,
      normalMap: edge.normalMap,
      normalScale: new Vector2(0.5, 0.5),
      roughness: 0.95,
      side: FrontSide,
      // The fore-edge is hollow, so from above some of it is seen exactly edge-on. Such slivers have no
      // definite depth, and would glint through the page that covers them.
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    this.setPaperColor(new Color(options.paperColor ?? DEFAULT_PAPER));
    this.fibres = paperFibres();
    this.solidShadow = solidShadow();
    this.leafShadow = shadowMaterial(0.12);
    this.textures = new PageTextures(
      options.rasterizer,
      {
        draftWidth: 448,
        fineWidth: 1792,
        draftCapacity: 48,
        fineCapacity: 8,
        ...options.textures,
      },
      (image) => this.setPaperColor(groundColor(image)),
    );

    this.leftPage = new PaperMaterial({
      map: this.blank,
      normalMap: this.fibres,
      ground: this.paperColor,
      punched: punchedFor(d, true),
    });
    this.rightPage = new PaperMaterial({
      map: this.blank,
      normalMap: this.fibres,
      ground: this.paperColor,
      punched: punchedFor(d),
    });
    this.leftBlock = new PageBlock(
      d,
      'left',
      this.leftPage,
      this.edgeMaterial,
      this.solidShadow,
      this.holeMaterial,
    );
    this.rightBlock = new PageBlock(
      d,
      'right',
      this.rightPage,
      this.edgeMaterial,
      this.solidShadow,
      this.holeMaterial,
    );
    this.binding = options.binding ?? bindBook(d, options.cover);
    this.local.add(this.binding, this.leftBlock, this.rightBlock);
    this.add(this.local);
    // The renderer is needed to upload textures ahead of time, and only drawing reveals it.
    this.binding.traverse((object) => {
      object.onBeforeRender = (renderer) => {
        this.renderer = renderer as WebGLRenderer;
      };
    });

    this.pose = solvePose(d, start, 0, 1);
    this.applyPose();
    // Measuring brings the binding's own matrices up to date, but not those above it.
    this.updateMatrixWorld(true);
    this.closedBounds = new Box3().setFromObject(this.binding, true);
    if (options.initiallyOpen) {
      solvePose(d, start, 1, 1, this.pose, this.cradle);
      this.applyPose();
    }
    this.updateWishes();
    this.bindTextures();
  }

  get state(): BookState {
    return this.model.state;
  }

  /** 0 with a cover shut, 1 with both covers down. */
  get openness(): number {
    return Math.min(this.model.front.value, this.model.back.value);
  }

  /** Lowest page index visible on the current spread. */
  get pageIndex(): number {
    return Math.max(0, this.model.targetSpread * 2 - 1);
  }

  open(): void {
    this.endPeek();
    this.model.open();
  }

  /** Closes over the current spread. By default the front cover is on top, unless at the very end. */
  close(cover?: CoverSide): void {
    this.endPeek();
    this.model.close(cover);
  }

  /** Riffles to the spread showing `pageIndex`, opening the book if it is closed. */
  goToPage(pageIndex: number): void {
    this.endPeek();
    this.model.goToSpread(spreadOfPage(pageIndex, this.dimensions.leafCount));
  }

  /** Turns one page forward; opens a closed book, and closes it after the last page. */
  next(): void {
    this.endPeek();
    this.model.next();
  }

  previous(): void {
    this.endPeek();
    this.model.previous();
  }

  /**
   * Puts all pages where they are bound without turning them, for readers who ask for less motion. Covers
   * still take their time. Does nothing while a page is held.
   */
  skip(): void {
    const { ledger, targetSpread } = this.model;
    if (ledger.flights.length === 0 && ledger.spread === targetSpread) return;
    if (!this.model.skip()) return;
    for (const leaf of this.leaves) if (leaf.inUse) this.retire(leaf);
    for (const block of this.blocks) {
      if (!block.inUse) continue;
      for (const face of block.faces) this.group.remove(face);
      block.finish();
    }
    this.weight = targetSpread;
    this.weightRate = 0;
    this.settlePose();
    this.updateWishes();
    this.bindTextures();
    this.needsRender = true;
  }

  /** Advances the simulation. Returns whether anything visible has changed. */
  update(dt: number): boolean {
    this.frame = dt = Math.min(dt, 0.1);
    let changed = false;
    this.textures.pump(this.renderer);

    if (!this.model.idle || this.leaves.some((leaf) => leaf.held)) {
      this.model.step(dt);
      changed = true;
    }
    this.stepBlocks(dt);
    if (this.easeWeight(dt) || changed) {
      this.settlePose();
      this.reportCover();
      changed = true;
    }
    if (this.stepLeaves(dt)) changed = true;
    this.landBlocks();
    if (changed || this.textures.dirty) {
      this.textures.dirty = false;
      this.bindTextures();
      changed = true;
    }
    if (changed) this.needsRender = true;
    return changed;
  }

  /** @internal Takes the top leaf of a stack in hand. */
  grabLeaf(from: Side, u: number, v: number, peek = false): FlyingLeaf | null {
    const flight = this.model.grabLeaf(from, peek);
    if (!flight) return null;
    const leaf = this.leafOf(flight) ?? this.takeOff(flight, from);
    if (!leaf) return null;
    leaf.held = true;
    leaf.peeking = peek;
    leaf.sheet.grab(u, v);
    this.updateWishes();
    if (!peek) this.report('page', 'lift', leaf.edge, leaf.edgeVelocity, 1);
    return leaf;
  }

  /** @internal The leaf lifted under a hovering pointer is now held in earnest. */
  confirmGrab(leaf: FlyingLeaf, u: number, v: number): void {
    leaf.peeking = false;
    leaf.sheet.grab(u, v);
    this.model.confirmGrab();
    this.report('page', 'lift', leaf.edge, leaf.edgeVelocity, 1);
  }

  /** @internal */
  endPeek(): void {
    for (const leaf of this.leaves) if (leaf.peeking) this.releaseLeaf(leaf);
  }

  /** @internal Lets a held leaf fall. With `side`, it is thrown there, or carried if it was only clicked. */
  releaseLeaf(leaf: FlyingLeaf, side?: Side, clicked = false): void {
    if (!leaf.held) return;
    leaf.held = leaf.peeking = false;
    if (side && clicked) leaf.sheet.turnTo(side, { duration: TURN_TIME });
    else if (side) leaf.sheet.toss(side);
    else leaf.sheet.release();
    leaf.lastSide = leaf.sheet.side;
    this.model.releaseLeaf(leaf.sheet.side);
  }

  /** The pages now in view can be read. Until then they are blank, or too coarse for small type. */
  get legible(): boolean {
    const { spread, leftPage, rightPage } = this.state;
    return (
      spread === this.model.ledger.spread &&
      [leftPage, rightPage].every((page) => page === null || this.textures.isFine(page))
    );
  }

  /** Whether only the pages that it lies open at are painted, as of a book that waits to take the place of another. */
  get frugal(): boolean {
    return this.isFrugal;
  }

  set frugal(frugal: boolean) {
    this.isFrugal = frugal;
    this.updateWishes();
  }

  /** Page textures wanted for this spread have all arrived. */
  get sharp(): boolean {
    return this.textures.complete;
  }

  /**
   * The rasterizer would now draw this page differently, between these fractions of its height. The old picture is
   * shown until then. Quickest with a `PatchingRasterizer`.
   */
  redraw(page: number, from = 0, to = 1): void {
    this.textures.redraw(page, from, to);
  }

  /** Shows a caret and selected text. They are seen on pages at rest only, not on those being turned. */
  setMarks(marks: readonly PageMarks[]): void {
    if (!this.marks) {
      if (marks.length === 0) return;
      const left = new MarksMesh(this.leftBlock.page.geometry);
      const right = new MarksMesh(this.rightBlock.page.geometry);
      this.leftBlock.add(left);
      this.rightBlock.add(right);
      this.marks = { left, right, shown: marks };
    }
    this.marks.shown = marks;
    this.showMarks();
    this.needsRender = true;
  }

  /** Where a place on a page is in the world, if that page lies open; fractions from its left and upper edges. */
  placeOnPage(page: number, x: number, y: number, out: Vector3): Vector3 | null {
    const { restingLeft, restingRight } = this.model.ledger;
    const left = page === restingLeft * 2 - 1;
    if (!left && page !== restingRight * 2) return null;
    const { position, uv } = (left ? this.leftBlock : this.rightBlock).page.geometry.attributes;
    // Two points for every column, which follow each other from the spine outward.
    const last = position!.count - 4;
    const outward = left ? -1 : 1;
    let column = 0;
    while (column < last && (x - uv!.getX(column + 2)) * outward > 0) column += 2;
    const [from, to] = [uv!.getX(column), uv!.getX(column + 2)];
    out.fromBufferAttribute(position as BufferAttribute, column);
    velocity.fromBufferAttribute(position as BufferAttribute, column + 2);
    out.lerp(velocity, to === from ? 0 : (x - from) / (to - from));
    out.z = (y - 0.5) * this.dimensions.pageHeight;
    return this.local.localToWorld(out);
  }

  dispose(): void {
    this.textures.dispose();
    this.marks?.left.dispose();
    this.marks?.right.dispose();
    this.binding.dispose();
    this.leftBlock.dispose();
    this.rightBlock.dispose();
    for (const leaf of this.leaves) leaf.dispose();
    for (const block of this.blocks) block.dispose();
    for (const texture of [
      this.blank,
      this.fibres,
      this.edgeMaterial.map!,
      this.edgeMaterial.normalMap!,
    ]) {
      texture.dispose();
    }
    for (const material of [
      this.leftPage,
      this.rightPage,
      this.edgeMaterial,
      this.holeMaterial,
      this.solidShadow,
      this.leafShadow,
    ]) {
      material.dispose();
    }
    this.removeFromParent();
  }

  private launch(flight: Flight, manner: Manner): void {
    const from: Side = flight.side === 'left' ? 'right' : 'left';
    if (flight.block) {
      this.hurry(flight, RIFFLE_PACE);
      (this.blockOf(flight) ?? this.takeOffBlock(flight, from)).send();
      return;
    }
    const riffling = manner !== 'single';
    const returning = this.leafOf(flight);
    // Leaves sent back together follow one another.
    const ahead = returning ? this.model.ledger.flights.filter((f) => f.side === flight.side) : [];
    const leaf = returning ?? this.takeOff(flight, from, riffling ? 'coarse' : 'fine');
    if (!leaf) return;
    this.hurry(flight, FOLLOWED_PACE);
    leaf.sheet.turnTo(flight.side, {
      duration:
        { single: TURN_TIME, riffle: RIFFLE_TIME, last: LAST_TIME }[manner] +
        0.11 * Math.max(0, ahead.length - 1),
      until: riffling ? 0.86 : undefined,
      pace: { single: 1, riffle: RIFFLE_PACE, last: LAST_PACE }[manner],
      v: 0.8 + 0.12 * this.random(),
      lift: riffling ? 0.9 + 0.2 * this.random() : 1,
    });
    leaf.lastSide = leaf.sheet.side;
    this.updateWishes();
    this.report('page', 'lift', leaf.edge, leaf.edgeVelocity, 1);
  }

  /** Makes the leaves going the same way as `flight` come down at least at this pace. */
  private hurry(flight: Flight, pace: number): void {
    for (const { sheet, flight: other } of this.leaves)
      if (other && other !== flight && other.side === flight.side)
        sheet.pace = Math.max(sheet.pace, pace);
  }

  private takeOffBlock(flight: Flight, from: Side): LeafBlock {
    this.clearStack(from);
    const block = this.spareBlock();
    const like = this.blocks.find((other) => other.inUse);
    block.start(flight, like);
    if (from === 'left') this.weight = Math.max(0, this.weight - leavesIn(flight));
    this.groupBlock(block);
    this.layStacks();
    this.shapeBlocks(0);
    this.updateWishes();
    this.bindTextures();
    this.report('page', 'lift', block.edge, block.edgeVelocity, leavesIn(flight));
    return block;
  }

  private part(whole: Flight, part: Flight): void {
    const block = this.spareBlock();
    block.partFrom(this.blockOf(whole)!, part);
    this.groupBlock(block);
    this.shapeBlocks(0);
    this.updateWishes();
    this.bindTextures();
  }

  private spareBlock(): LeafBlock {
    let block = this.blocks.find((candidate) => !candidate.inUse);
    if (!block) {
      block = new LeafBlock(
        this.dimensions,
        this.blank,
        this.paperColor,
        this.fibres,
        this.edgeMaterial,
        this.solidShadow,
      );
      this.blocks.push(block);
      this.local.add(block);
    }
    return block;
  }

  private groupBlock(block: LeafBlock): void {
    const at = this.placeInGroup(block.flight!);
    this.group.insert(block.faces[0], at);
    this.group.insert(block.faces[1], at + 1);
  }

  /** Where the sheets of a flight belong in the group; a block has two, its outer pages. */
  private placeInGroup(flight: Flight): number {
    let at = 0;
    for (const other of this.model.ledger.flights) {
      if (other === flight) break;
      at += other.block ? 2 : 1;
    }
    return at;
  }

  /** Leaves on the left as the balance of the book has it; those in a block count by its progress. */
  private get leavesTurned(): number {
    let turned = this.weight;
    for (const { flight, progress } of this.blocks)
      if (flight) turned += leavesIn(flight) * progress;
    return Math.min(this.dimensions.leafCount, turned);
  }

  private get leavesInBlocks(): number {
    let leaves = 0;
    for (const { flight } of this.blocks) if (flight) leaves += leavesIn(flight);
    return leaves;
  }

  private layStacks(): void {
    const right = this.dimensions.leafCount - this.weight - this.leavesInBlocks;
    this.leftBlock.update(this.pose, this.weight);
    this.rightBlock.update(this.pose, Math.max(0, right));
    this.grounds.length = 0;
  }

  /** Leaves of the blocks between a flight and the board on one side. */
  private leavesBetween(flight: Flight, side: Side): number {
    const { flights } = this.model.ledger;
    const at = flights.indexOf(flight);
    let leaves = 0;
    flights.forEach((other, i) => {
      if (other.block && (side === 'left' ? i < at : i > at)) leaves += leavesIn(other);
    });
    return leaves;
  }

  /** The stack that a leaf will find on one side, once the blocks in its way have landed there. */
  private groundOf(flight: Flight | null, side: Side): StackProfile {
    const stack = side === 'left' ? this.leftBlock : this.rightBlock;
    const extra = flight && this.leavesInBlocks > 0 ? this.leavesBetween(flight, side) : 0;
    if (extra === 0) return stack.profile;
    const resting =
      side === 'left' ? this.weight : this.dimensions.leafCount - this.weight - this.leavesInBlocks;
    const leaves = Math.max(0, resting) + extra;
    let ground = this.grounds.find((g) => g.side === side && g.leaves === leaves);
    if (!ground) {
      ground = { side, leaves, profile: new StackProfile(this.dimensions, side, 2) };
      ground.profile.update(this.pose, leaves);
      this.grounds.push(ground);
    }
    return ground.profile;
  }

  /** Where a leaf on a coil has its edge when it leaves the coil in the direction `angle`. */
  private edgeOf(flight: Flight, angle: number, out: { x: number; y: number }): void {
    const right = this.dimensions.leafCount - this.weight - this.leavesInBlocks;
    edgeInFlight(
      this.dimensions,
      this.pose,
      angle,
      Math.max(0, right) + this.leavesBetween(flight, 'right'),
      this.weight + this.leavesBetween(flight, 'left'),
      out,
    );
  }

  /** Where a leaf in the air is bound, and from which stack it comes. */
  private spineOf(flight: Flight, from: Side): { x: number; y: number } {
    if (isNotebook(this.dimensions)) {
      const { leftBoardAngle, rightBoardAngle } = this.pose;
      this.edgeOf(flight, from === 'left' ? leftBoardAngle : rightBoardAngle, spine);
      return spine;
    }
    if (this.leavesInBlocks === 0) return { x: this.pose.gutterX, y: this.pose.gutterY };
    const { leafCount } = this.dimensions;
    const right = leafCount - this.weight - this.leavesInBlocks;
    const across = (right + this.leavesBetween(flight, 'right')) / leafCount;
    spinePoint(this.dimensions, this.pose, Math.max(0, Math.min(1, across)), spine);
    return spine;
  }

  private stepBlocks(dt: number): void {
    const { flights } = this.model.ledger;
    flights.forEach((flight, i) => {
      const block = flight.block && this.blockOf(flight);
      if (!block) return;
      // A single leaf ahead of it, on its way to the same stack, is not to be run over.
      const next = flights[flight.side === 'left' ? i - 1 : i + 1];
      const leaf = next && next.side === flight.side ? this.leafOf(next) : undefined;
      block.step(dt, leaf?.sheet.progress);
    });
    for (let i = 0; i + 1 < flights.length;) {
      const flight = flights[i++]!;
      const next = flights[i]!;
      const block = this.blockOf(flight);
      const other = this.blockOf(next);
      if (!block && !other) continue;
      const at = block?.progress ?? this.leafOf(flight)?.sheet.progress ?? 1;
      const gap = at - (other?.progress ?? this.leafOf(next)?.sheet.progress ?? 0);
      if (flight.side !== next.side) {
        if (block && other && gap < 0) block.meet(other);
      } else if (!flight.landed && !next.landed && gap < (block && other ? TOGETHER : 0)) {
        this.join(flight, next);
        i--;
      }
    }
  }

  /** Two blocks have met, or a block has swept up a single leaf. */
  private join(flight: Flight, next: Flight): void {
    const [whole, part] = flight.block ? [flight, next] : [next, flight];
    const block = this.blockOf(whole)!;
    const other = this.blockOf(part);
    const leaf = this.leafOf(part);
    if (other) {
      block.meet(other);
      for (const face of other.faces) this.group.remove(face);
      other.finish();
    }
    if (leaf) {
      this.retire(leaf);
      // The posture counts single leaves by where they are bound.
      if (part.side === 'left') this.weight = Math.max(0, this.weight - 1);
    }
    this.model.ledger.merge(whole, part);
    block.send();
    // Its middle is now elsewhere, which is not a movement.
    this.shapeBlocks(0);
    this.updateWishes();
    this.bindTextures();
  }

  /** Keeps the hands that turn single leaves from pulling them through what is in front of them. */
  private leashLeaves(): void {
    const { flights } = this.model.ledger;
    flights.forEach((flight, i) => {
      const sheet = this.leafOf(flight)?.sheet;
      if (!sheet) return;
      const next = flights[flight.side === 'left' ? i - 1 : i + 1];
      sheet.leash = Infinity;
      if (next?.side !== flight.side) return;
      const block = this.blockOf(next);
      const at = block?.progress ?? this.leafOf(next)?.sheet.progress ?? 1;
      sheet.leash = (flight.side === 'left' ? at : 1 - at) + (block ? 0 : LEAF_LEAD);
    });
  }

  /** Rebuilds the blocks, from left to right. */
  private shapeBlocks(dt: number): void {
    if (this.leavesInBlocks === 0) return;
    const { leafCount } = this.dimensions;
    const right = Math.max(0, leafCount - this.weight - this.leavesInBlocks);
    let ahead: LeafBlock | undefined;
    for (const flight of this.model.ledger.flights) {
      const block = flight.block && this.blockOf(flight);
      if (!block) continue;
      const onLeft = this.weight + this.leavesBetween(flight, 'left');
      block.update(this.pose, onLeft, right + this.leavesBetween(flight, 'right'), dt, ahead);
      ahead = block;
    }
  }

  private landBlocks(): void {
    for (const block of this.blocks) {
      const { flight } = block;
      if (!flight) continue;
      const leaves = leavesIn(flight);
      if (!flight.touched && block.touches) this.reportContact(flight, block.edge, block.strength);
      if (!flight.landed && block.down) {
        this.report('page', 'land', block.edge, block.edgeVelocity, leaves);
        this.model.land(flight, (settled) => this.settle(settled));
      } else if (!flight.landed) {
        this.report('page', 'move', block.edge, block.edgeVelocity, leaves);
      }
    }
  }

  private takeOff(flight: Flight, from: Side, detail: LeafDetail = 'fine'): FlyingLeaf | null {
    this.clearStack(from);
    let leaf = this.leaves.find((candidate) => !candidate.inUse && candidate.detail === detail);
    if (!leaf) {
      let created: FlyingLeaf | undefined;
      created = new FlyingLeaf(
        this.dimensions,
        this.supportFor(() => created?.flight ?? null),
        this.blank,
        this.paperColor,
        this.fibres,
        this.leafShadow,
        detail,
        isNotebook(this.dimensions)
          ? (angle, out) => {
              if (created?.flight) this.edgeOf(created.flight, angle, out);
            }
          : undefined,
      );
      leaf = created;
      this.leaves.push(leaf);
      this.local.add(leaf.mesh);
    }
    const { x, y } = this.spineOf(flight, from);
    leaf.start(flight, from, this.groundOf(flight, from), x, y);
    this.group.insert(leaf.sheet, this.placeInGroup(flight));
    this.bindTextures();
    return leaf;
  }

  private supportFor(flight: () => Flight | null): SupportSurface {
    return {
      heightAt: (x) => {
        const side = x < this.pose.gutterX ? 'left' : 'right';
        const height = this.groundOf(flight(), side).heightAt(x);
        return height === -Infinity ? 0 : height;
      },
      restPoint: (side, u, out) => this.groundOf(flight(), side).pointAt(u, out),
    };
  }

  /** A sheet still easing onto this stack would be hidden under the next one to leave it. */
  private clearStack(side: Side): void {
    for (const leaf of this.leaves)
      if (leaf.inUse && !leaf.flight && leaf.lastSide === side) this.retire(leaf);
  }

  private retire(leaf: FlyingLeaf): void {
    leaf.finish();
    this.group.remove(leaf.sheet);
  }

  private blockOf(flight: Flight): LeafBlock | undefined {
    return this.blocks.find((block) => block.flight === flight);
  }

  private leafOf(flight: Flight): FlyingLeaf | undefined {
    return this.leaves.find((leaf) => leaf.flight === flight);
  }

  private stepLeaves(dt: number): boolean {
    if (!this.leaves.some((leaf) => leaf.inUse)) return false;
    for (const leaf of this.leaves) {
      // On a coil the leaf itself decides where its edge is.
      if (!leaf.flight || isNotebook(this.dimensions)) continue;
      const { x, y } = this.spineOf(leaf.flight, leaf.flight.side);
      leaf.sheet.setSpine(x, y);
    }
    this.leashLeaves();
    this.group.step(dt);

    for (const leaf of this.leaves) {
      if (!leaf.inUse) continue;
      const { flight, sheet } = leaf;
      if (flight && !leaf.held) {
        const side: PaperSide = sheet.side;
        if (side !== leaf.lastSide) this.model.redirect(flight, side);
        else if (side !== flight.side) sheet.turnTo(flight.side);
        leaf.lastSide = sheet.side;
        const ground = this.groundOf(flight, flight.side);
        if (!flight.landed && leaf.takeTouch(ground))
          this.reportContact(flight, leaf.edge, leaf.strength);
        if (!flight.landed && leaf.isDown(ground)) {
          this.report('page', 'land', leaf.edge, leaf.edgeVelocity, 1);
          this.model.land(flight, (settled) => this.settle(settled));
        }
      }
      leaf.update(
        dt,
        this.groundOf(leaf.flight, 'left'),
        this.groundOf(leaf.flight, 'right'),
        this.pose,
      );
      if (!leaf.inUse) this.group.remove(sheet);
      else if (leaf.flight && !sheet.atRest) {
        this.report('page', 'move', leaf.edge, leaf.edgeVelocity, 1);
      }
    }
    return true;
  }

  private settle(flight: Flight): void {
    const block = this.blockOf(flight);
    if (block) {
      for (const face of block.faces) this.group.remove(face);
      if (flight.side === 'left') this.weight += leavesIn(flight);
      block.finish();
      this.layStacks();
      this.updateWishes();
      return;
    }
    const leaf = this.leafOf(flight);
    if (!leaf) return;
    leaf.settle((flight.side === 'left' ? this.leftBlock : this.rightBlock).profile);
    this.group.remove(leaf.sheet);
    this.updateWishes();
  }

  /** Critically damped approach of the binding to the weight now on the left. */
  private easeWeight(dt: number): boolean {
    const { ledger } = this.model;
    let goal = ledger.spread;
    for (const flight of ledger.flights)
      if (flight.block && flight.side === 'left') goal -= leavesIn(flight);
    if (this.weight === goal && this.weightRate === 0) return false;
    const omega = 1 / POSE_LAG;
    const offset = this.weight - goal;
    const drift = (this.weightRate + omega * offset) * dt;
    const decay = Math.exp(-omega * dt);
    this.weightRate = (this.weightRate - omega * drift) * decay;
    this.weight = goal + (offset + drift) * decay;
    if (Math.abs(this.weight - goal) < 0.01 && Math.abs(this.weightRate) < 0.05) {
      this.weight = goal;
      this.weightRate = 0;
    }
    const most = this.dimensions.leafCount - this.leavesInBlocks;
    this.weight = Math.max(0, Math.min(most, this.weight));
    return true;
  }

  private settlePose(): void {
    const { front, back } = this.model;
    solvePose(this.dimensions, this.leavesTurned, front.value, back.value, this.pose, this.cradle);
    this.applyPose();
  }

  private applyPose(): void {
    this.local.position.x = this.pose.shiftX;
    this.layStacks();
    this.shapeBlocks(this.frame);
    this.binding.update(this.pose);
  }

  private bindTextures(): void {
    const { ledger } = this.model;
    const of = (page: number) => this.textures.best(page) ?? this.blank;
    this.leftPage.setMaps(of(ledger.restingLeft * 2 - 1));
    this.rightPage.setMaps(of(ledger.restingRight * 2));
    this.leftBlock.bare = ledger.restingLeft === 0;
    this.rightBlock.bare = ledger.restingRight === this.dimensions.leafCount;
    this.showMarks();
    for (const leaf of this.leaves) {
      if (!leaf.flight) continue;
      leaf.mesh.material.setMaps(of(leaf.flight.first * 2), of(leaf.flight.last * 2 + 1));
    }
    for (const block of this.blocks)
      if (block.flight) block.setMaps(of(block.flight.first * 2), of(block.flight.last * 2 + 1));
  }

  private showMarks(): void {
    if (!this.marks) return;
    const { left, right, shown } = this.marks;
    const { restingLeft, restingRight } = this.model.ledger;
    left.show(shown.find(({ page }) => page === restingLeft * 2 - 1));
    right.show(shown.find(({ page }) => page === restingRight * 2));
  }

  /** What to draw next: the spread being read, sheets in the air, the riffle ahead, neighbours. */
  private updateWishes(): void {
    const wishes: { page: number; tier: Tier }[] = [];
    const add = (page: number, tier: Tier) => wishes.push({ page, tier });
    const { ledger, targetSpread } = this.model;
    const here = [targetSpread * 2, targetSpread * 2 - 1];
    if (this.isFrugal) return this.textures.want(here.map((page) => ({ page, tier: 'fine' })));
    for (const page of here) add(page, 'draft');
    for (const flight of ledger.flights) {
      add(flight.first * 2, 'draft');
      add(flight.last * 2 + 1, 'draft');
    }
    for (let at = ledger.spread; at !== targetSpread;) {
      const direction = Math.sign(targetSpread - at);
      const next = at + direction * nextHandful(Math.abs(targetSpread - at));
      add(Math.min(at, next) * 2, 'draft');
      add(Math.max(at, next) * 2 - 1, 'draft');
      at = next;
    }
    for (const page of here) add(page, 'fine');
    for (const page of [2, 1, -1, -2]) add(targetSpread * 2 + page + (page < 0 ? -1 : 0), 'draft');
    for (const page of [1, 2, -2, -3]) add(targetSpread * 2 + page, 'fine');
    for (const page of [3, 4, -4, -5, 5, 6]) add(targetSpread * 2 + page, 'draft');
    this.textures.want(wishes);
  }

  private setPaperColor(color: Color): void {
    const hex = color.getHex(SRGBColorSpace);
    (this.blank.image.data as Uint8Array).set([hex >> 16, (hex >> 8) & 255, hex & 255, 255]);
    this.blank.needsUpdate = true;
    this.edgeMaterial.color.copy(color);
    this.holeMaterial.color.copy(color).multiplyScalar(0.4);
    this.paperColor.copy(color);
  }

  private reportCover(): void {
    const cover = this.model.cover;
    if (cover.velocity === 0) return;
    const front = this.model.coverSide === 'front';
    const board = front ? this.binding.frontBoard : this.binding.backBoard;
    const reach = this.dimensions.pageWidth;
    const { x, y } = board.position;
    const angle = board.rotation.z;
    this.coverEdge.set(x + reach * Math.cos(angle), y + reach * Math.sin(angle), 0);
    const spin = (front ? 1 : -1) * Math.PI * cover.velocity;
    velocity.set(-Math.sin(angle), Math.cos(angle), 0).multiplyScalar(spin * reach);
    this.report('cover', 'move', this.coverEdge, velocity, 0);
    // The cushion of air lets a cover down slowly; it is heard when it touches, not when it stops.
    const down = Math.abs(cover.target - cover.value) < 0.012 && !cover.held;
    if (down && !this.coverDown) this.report('cover', 'land', this.coverEdge, velocity, 0);
    if (!down && this.coverDown) this.report('cover', 'lift', this.coverEdge, velocity, 0);
    this.coverDown = down;
  }

  private reportContact(flight: Flight, position: Vector3, strength: number): void {
    const { contact } = this;
    const { ledger, targetSpread, jump } = this.model;
    flight.touched = true;
    contact.leaf = flight.id;
    contact.side = flight.side;
    contact.strength = strength;
    contact.leaves = leavesIn(flight);
    contact.jump = jump?.id ?? 0;
    this.local.localToWorld(contact.position.copy(position));
    this.dispatchEvent({ type: 'contact', contact });

    if (!jump) return;
    const over = ledger.spread === targetSpread && ledger.flights.every((f) => f.touched);
    if (
      !jump.landed &&
      ((flight.side === jump.side && (flight.block || jump.block === 0)) || over)
    ) {
      jump.landed = true;
      this.reportJump('land', jump, position, strength);
    }
    if (!over) return;
    this.model.endJump();
    this.reportJump('end', jump, position);
  }

  private reportJump(
    phase: BookJump['phase'],
    { id, side, leaves, block, sheets }: Jump,
    position = this.foreEdge.set(this.dimensions.pageWidth * (side === 'left' ? 1 : -1), 0, 0),
    strength = 0,
  ): void {
    const alone = LAST_FLIGHT + (sheets - 1) * 0.1;
    const landing = block > 0 ? 0.88 * blockTime(block) : RIFFLE_FLIGHT;
    const whole =
      block > 0 ? BLOCK_LEAD * blockTime(block) + LAST_FLIGHT + (sheets - 2) * 0.1 : alone;
    const jump: BookJump = {
      id,
      phase,
      from: side === 'left' ? 'right' : 'left',
      to: side,
      leaves,
      block,
      sheets,
      duration: phase === 'begin' ? whole : phase === 'land' ? Math.max(0, whole - landing) : 0,
      landing: phase === 'begin' ? landing : 0,
      strength,
      position: this.local.localToWorld(new Vector3().copy(position)),
    };
    this.dispatchEvent({ type: 'jump', jump });
  }

  private report(
    kind: BookMotion['kind'],
    phase: BookMotion['phase'],
    position: Vector3,
    speed: Vector3,
    leaves: number,
  ): void {
    const { motion } = this;
    motion.kind = kind;
    motion.phase = phase;
    motion.leaves = leaves;
    motion.jump = kind === 'page' ? (this.model.jump?.id ?? 0) : 0;
    this.local.localToWorld(motion.position.copy(position));
    const length = speed.length();
    motion.velocity.copy(speed).transformDirection(this.local.matrixWorld).multiplyScalar(length);
    this.dispatchEvent({ type: 'motion', motion });
  }

  /** Small variations between turns; a multiplicative generator is random enough for that. */
  private random(): number {
    this.randomSeed = (this.randomSeed * 48271) % 2147483647;
    return this.randomSeed / 2147483647;
  }
}

const velocity = new Vector3();
const spine = { x: 0, y: 0 };

/** Colour of the unprinted corner of a page. */
function groundColor(image: CanvasImageSource): Color {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 2, 2, 4, 4, 0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return new Color().setRGB(r! / 255, g! / 255, b! / 255, SRGBColorSpace);
}
