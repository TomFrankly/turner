import type { BookDimensions, PageRasterizer } from '@turner/core';
import { SheetGroup, type Side as PaperSide, type SupportSurface } from '@turner/paper';
import {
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
import { Binding, type JacketArt } from './binding.ts';
import { BookModel, type BookState, type CoverSide } from './book-model.ts';
import { FlyingLeaf, type LeafDetail } from './flying-leaf.ts';
import { riffleChunk, spreadOfPage, type Flight, type Side } from './leaf-ledger.ts';
import {
  DEFAULT_PAPER,
  fibreNormals,
  leafEdgeTextures,
  PaperMaterial,
  shadowMaterial,
} from './materials.ts';
import { PageBlock } from './page-block.ts';
import { PageTextures, type PageTexturesOptions, type Tier } from './page-textures.ts';
import { solvePose, type BookPose } from './pose.ts';

/** Something of the book moving through the air. World centimetres and seconds. */
export interface BookMotion {
  kind: 'page' | 'cover';
  /** `lift` and `land` mark the ends of a movement, `move` is sent every frame in between. */
  phase: 'lift' | 'move' | 'land';
  position: Vector3;
  velocity: Vector3;
  /** Leaves carried by the sheet; more than one in a riffle. */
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
  /** Leaves carried by the sheet; more than one in a riffle. */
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
  /** `jump` is reused between events. */
  jump: { jump: BookJump };
}

export interface BookObjectOptions {
  dimensions: BookDimensions;
  rasterizer: PageRasterizer;
  cover: JacketArt;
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
const RIFFLE_TIME = 0.36;
/** Haste with which pages come down in a riffle, and when another page is already following. */
const RIFFLE_PACE = 3;
const FOLLOWED_PACE = 1.7;

/**
 * A case-bound book that can be opened, shut and paged through. Units are centimetres; the desk is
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
  readonly binding: Binding;
  /** @internal */
  readonly pose: BookPose;

  private readonly textures: PageTextures;
  private readonly blank: DataTexture;
  private readonly paperColor = new Color();
  private readonly fibres: Texture;
  private readonly edgeMaterial: MeshStandardMaterial;
  private readonly solidShadow: MeshDepthMaterial;
  private readonly leafShadow: MeshDepthMaterial;
  private readonly leftPage: PaperMaterial;
  private readonly rightPage: PaperMaterial;

  private readonly leaves: FlyingLeaf[] = [];
  private readonly group = new SheetGroup();
  private readonly support: SupportSurface;
  /** Leaves on the left as the binding sees them, easing toward the true count. */
  private weight: number;
  private weightRate = 0;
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
  private coverDown = true;
  private readonly maxSheets: number;
  private readonly cradle: number;
  private randomSeed = 1;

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
        onLaunch: (flight, riffling) => this.launch(flight, riffling),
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
    });
    this.setPaperColor(new Color(options.paperColor ?? DEFAULT_PAPER));
    this.fibres = fibreNormals();
    this.fibres.repeat.set(5, 7.5);
    this.solidShadow = shadowMaterial(0.05);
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
    });
    this.rightPage = new PaperMaterial({
      map: this.blank,
      normalMap: this.fibres,
      ground: this.paperColor,
    });
    this.leftBlock = new PageBlock(d, 'left', this.leftPage, this.edgeMaterial, this.solidShadow);
    this.rightBlock = new PageBlock(
      d,
      'right',
      this.rightPage,
      this.edgeMaterial,
      this.solidShadow,
    );
    this.binding = new Binding(d, options.cover, this.fibres, this.solidShadow);
    this.local.add(this.binding, this.leftBlock, this.rightBlock);
    this.add(this.local);
    // The renderer is needed to upload textures ahead of time, and only drawing reveals it.
    this.binding.traverse((object) => {
      object.onBeforeRender = (renderer) => {
        this.renderer = renderer as WebGLRenderer;
      };
    });

    this.support = {
      heightAt: (x) => {
        const side = x < this.pose.gutterX ? this.leftBlock : this.rightBlock;
        const height = side.profile.heightAt(x);
        return height === -Infinity ? 0 : height;
      },
      restPoint: (side, u, out) =>
        (side === 'left' ? this.leftBlock : this.rightBlock).profile.pointAt(u, out),
    };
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

  /** Advances the simulation. Returns whether anything visible has changed. */
  update(dt: number): boolean {
    dt = Math.min(dt, 0.1);
    let changed = false;
    this.textures.pump(this.renderer);

    if (!this.model.idle || this.leaves.some((leaf) => leaf.held)) {
      this.model.step(dt);
      changed = true;
    }
    if (this.easeWeight(dt) || changed) {
      solvePose(
        this.dimensions,
        this.weight,
        this.model.front.value,
        this.model.back.value,
        this.pose,
        this.cradle,
      );
      this.applyPose();
      this.reportCover();
      changed = true;
    }
    if (this.stepLeaves(dt)) changed = true;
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

  /** Page textures wanted for this spread have all arrived. */
  get sharp(): boolean {
    return this.textures.complete;
  }

  dispose(): void {
    this.textures.dispose();
    this.binding.dispose();
    this.leftBlock.dispose();
    this.rightBlock.dispose();
    for (const leaf of this.leaves) leaf.dispose();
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
      this.solidShadow,
      this.leafShadow,
    ]) {
      material.dispose();
    }
    this.removeFromParent();
  }

  private launch(flight: Flight, riffling: boolean): void {
    const from: Side = flight.side === 'left' ? 'right' : 'left';
    const leaf = this.leafOf(flight) ?? this.takeOff(flight, from, riffling ? 'coarse' : 'fine');
    if (!leaf) return;
    for (const { sheet, flight: ahead } of this.leaves)
      if (ahead && ahead !== flight && ahead.side === flight.side)
        sheet.pace = Math.max(sheet.pace, FOLLOWED_PACE);
    leaf.sheet.turnTo(flight.side, {
      duration: riffling ? RIFFLE_TIME : TURN_TIME,
      until: riffling ? 0.86 : undefined,
      pace: riffling ? RIFFLE_PACE : 1,
      v: 0.8 + 0.12 * this.random(),
      lift: riffling ? 0.9 + 0.2 * this.random() : 1,
    });
    leaf.lastSide = leaf.sheet.side;
    this.updateWishes();
    this.report('page', 'lift', leaf.edge, leaf.edgeVelocity, flight.last - flight.first + 1);
  }

  private takeOff(flight: Flight, from: Side, detail: LeafDetail = 'fine'): FlyingLeaf | null {
    // A sheet still easing onto this stack would be hidden under the new one.
    for (const leaf of this.leaves)
      if (leaf.inUse && !leaf.flight && leaf.lastSide === from) this.retire(leaf);
    let leaf = this.leaves.find((candidate) => !candidate.inUse && candidate.detail === detail);
    if (!leaf) {
      leaf = new FlyingLeaf(
        this.dimensions,
        this.support,
        this.blank,
        this.paperColor,
        this.fibres,
        this.leafShadow,
        detail,
      );
      this.leaves.push(leaf);
      this.local.add(leaf.mesh);
    }
    const block = from === 'left' ? this.leftBlock : this.rightBlock;
    leaf.start(flight, from, block.profile, this.pose.gutterX, this.pose.gutterY);
    this.group.insert(leaf.sheet, this.model.ledger.flights.indexOf(flight));
    this.bindTextures();
    return leaf;
  }

  private retire(leaf: FlyingLeaf): void {
    leaf.finish();
    this.group.remove(leaf.sheet);
  }

  private leafOf(flight: Flight): FlyingLeaf | undefined {
    return this.leaves.find((leaf) => leaf.flight === flight);
  }

  private stepLeaves(dt: number): boolean {
    if (!this.leaves.some((leaf) => leaf.inUse)) return false;
    for (const leaf of this.leaves) {
      if (leaf.flight) leaf.sheet.setSpine(this.pose.gutterX, this.pose.gutterY);
    }
    this.group.step(dt);

    for (const leaf of this.leaves) {
      if (!leaf.inUse) continue;
      const { flight, sheet } = leaf;
      if (flight && !leaf.held) {
        const side: PaperSide = sheet.side;
        if (side !== leaf.lastSide) this.model.redirect(flight, side);
        else if (side !== flight.side) sheet.turnTo(flight.side);
        leaf.lastSide = sheet.side;
        const block = flight.side === 'left' ? this.leftBlock : this.rightBlock;
        if (!flight.landed && leaf.takeTouch(block.profile)) this.reportContact(leaf, flight);
        if (!flight.landed && leaf.isDown(block.profile)) {
          this.report('page', 'land', leaf.edge, leaf.edgeVelocity, flight.last - flight.first + 1);
          this.model.land(flight, (settled) => this.settle(settled));
        }
      }
      leaf.update(dt);
      if (!leaf.inUse) this.group.remove(sheet);
      else if (leaf.flight && !sheet.atRest) {
        this.report(
          'page',
          'move',
          leaf.edge,
          leaf.edgeVelocity,
          leaf.flight.last - leaf.flight.first + 1,
        );
      }
    }
    return true;
  }

  private settle(flight: Flight): void {
    const leaf = this.leafOf(flight);
    if (!leaf) return;
    leaf.settle((flight.side === 'left' ? this.leftBlock : this.rightBlock).profile);
    this.group.remove(leaf.sheet);
    this.updateWishes();
  }

  /** Critically damped approach of the binding to the weight now on the left. */
  private easeWeight(dt: number): boolean {
    const goal = this.model.ledger.spread;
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
    this.weight = Math.max(0, Math.min(this.dimensions.leafCount, this.weight));
    return true;
  }

  private applyPose(): void {
    this.local.position.x = this.pose.shiftX;
    this.leftBlock.update(this.pose);
    this.rightBlock.update(this.pose);
    this.binding.update(this.pose);
  }

  private bindTextures(): void {
    const { ledger } = this.model;
    const of = (page: number) => this.textures.best(page) ?? this.blank;
    this.leftPage.setMaps(of(ledger.restingLeft * 2 - 1));
    this.rightPage.setMaps(of(ledger.restingRight * 2));
    for (const leaf of this.leaves) {
      if (!leaf.flight) continue;
      leaf.mesh.material.setMaps(of(leaf.flight.first * 2), of(leaf.flight.last * 2 + 1));
    }
  }

  /** What to draw next: the spread being read, sheets in the air, the riffle ahead, neighbours. */
  private updateWishes(): void {
    const wishes: { page: number; tier: Tier }[] = [];
    const add = (page: number, tier: Tier) => wishes.push({ page, tier });
    const { ledger, targetSpread } = this.model;
    const here = [targetSpread * 2, targetSpread * 2 - 1];
    for (const page of here) add(page, 'draft');
    for (const flight of ledger.flights) {
      add(flight.first * 2, 'draft');
      add(flight.last * 2 + 1, 'draft');
    }
    for (let at = ledger.spread; at !== targetSpread;) {
      const direction = Math.sign(targetSpread - at);
      const next = at + direction * riffleChunk(Math.abs(targetSpread - at));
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

  private reportContact(leaf: FlyingLeaf, flight: Flight): void {
    const { contact } = this;
    contact.leaf = flight.id;
    contact.side = flight.side;
    contact.strength = leaf.strength;
    contact.leaves = flight.last - flight.first + 1;
    this.local.localToWorld(contact.position.copy(leaf.edge));
    this.dispatchEvent({ type: 'contact', contact });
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

/** Colour of the unprinted corner of a page. */
function groundColor(image: CanvasImageSource): Color {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 2, 2, 4, 4, 0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return new Color().setRGB(r! / 255, g! / 255, b! / 255, SRGBColorSpace);
}
