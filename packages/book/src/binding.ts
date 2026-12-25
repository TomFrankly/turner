import type { BookDimensions, CoverArt } from '@turner/core';
import { type Preparation, uploadInStrips } from '@turner/scene/warm-up';
import {
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Vector2,
  type Material,
  type Object3D,
  Color,
  SRGBColorSpace,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  clothNormals,
  headbandTexture,
  paperFibres,
  printedJacket,
  shareTexture,
  solidShadow,
} from './materials.ts';
import { pageTexture } from './page-textures.ts';
import {
  blockThickness,
  boardReach,
  FOLD_ROUND,
  GROOVE,
  hasBoards,
  spinePoint,
  type BookPose,
} from './pose.ts';
import { StripGeometry } from './strip.ts';

/** Jacket artwork with, optionally, printed flaps; otherwise they take up the colour at the fore-edge. */
export interface JacketArt extends CoverArt {
  frontFlap?: CoverArt['front'];
  backFlap?: CoverArt['back'];
}

const printed = new WeakMap<CoverArt['front'], Texture>();

const panelsOf = ({ front, spine, back, frontFlap, backFlap }: JacketArt) =>
  [front, spine, back, frontFlap, backFlap].filter((image) => image !== undefined);

/**
 * Sends artwork to the graphics card ahead of the books that will be bound in it. It stays there until
 * `discardJacket`, or as long as one of them needs it.
 */
export function* prepareJacket(renderer: WebGLRenderer, art: JacketArt): Preparation {
  for (const image of panelsOf(art)) {
    const texture = pageTexture(image);
    printed.set(image, texture);
    yield* uploadInStrips(renderer, texture);
    yield;
  }
}

export function discardJacket(art: JacketArt): void {
  for (const image of panelsOf(art)) {
    printed.get(image)?.dispose();
    printed.delete(image);
  }
}

function textureOf(image: CoverArt['front']): Texture {
  const ready = printed.get(image);
  return ready ? shareTexture(ready) : pageTexture(image);
}

/** The jacket stands off the boards by this much, cm. */
const JACKET_OFFSET = 0.02;
/** Board to endpaper; any closer and the board's edges glint through at a distance. */
const SINK = 0.02;
const FLAP_WIDTH = 8.4;
const HINGE_POINTS = 12;
const SPINE_POINTS = 28;
const HEADBAND_RINGS = 28;
const HEADBAND_SIDES = 7;
const HEADBAND_RADIUS = 0.085;
/** Staples of a pamphlet: length, thickness, and how far from its middle, as a share of its height. */
const STAPLE = { length: 1.15, radius: 0.04, at: 0.26 };

/**
 * Case and dust jacket: two boards that swing on the spine, the flexible strip joining them, the
 * endpapers pasted inside and the headbands. A book without boards has a card cover and two staples instead.
 *
 * Board-local axes: x from the hinge to the fore-edge, y away from the hinge line across the
 * thickness. The inner face lies at y = 0 on both boards.
 */
export class Binding extends Group {
  readonly frontBoard = new Group();
  readonly backBoard = new Group();

  private readonly dimensions: BookDimensions;
  private readonly frontHinge: Mesh<StripGeometry>;
  private readonly spine: Mesh<StripGeometry>;
  private readonly backHinge: Mesh<StripGeometry>;
  private readonly clothSpine: Mesh<StripGeometry>;
  private readonly lining: Mesh<StripGeometry>;
  private readonly headbands: Mesh | null = null;
  private readonly staples: Mesh | null = null;
  private readonly textures: Texture[] = [];
  private readonly materials: Material[] = [];
  /** Control points of the jacket's path around the spine, x, y pairs from front to back. */
  private readonly control = new Float64Array(14);
  private readonly point = { x: 0, y: 0 };
  private readonly hingeShare: number;

  constructor(dimensions: BookDimensions, cover: JacketArt) {
    super();
    this.dimensions = dimensions;
    const fibres = paperFibres();
    this.textures.push(fibres);
    const shadow = this.keep(solidShadow());
    const length = dimensions.pageHeight + 2 * dimensions.boardSquare;

    const art = (image: CoverArt['front']) => {
      const map = textureOf(image);
      this.textures.push(map);
      return this.keep(printedJacket(map, fibres));
    };
    const flap = (
      image: CoverArt['front'] | undefined,
      panel: CoverArt['front'],
      foreEdge: 0 | 1,
    ) => {
      if (image) return art(image);
      const plain = this.keep(printedJacket(null, fibres));
      plain.color.copy(edgeColor(panel, foreEdge));
      return plain;
    };
    const front = art(cover.front);
    const back = art(cover.back);
    const spine = art(cover.spine);

    const weave = clothNormals();
    // One repeat is 16 threads; book cloth has about 20 to the centimetre.
    weave.repeat.set(1.25, 1.25);
    const cloth = this.keep(
      new MeshStandardMaterial({
        color: cover.clothColor,
        roughness: 0.88,
        normalMap: weave,
        normalScale: new Vector2(0.5, 0.5),
        side: DoubleSide,
      }),
    );
    const endpaper = this.keep(
      new MeshStandardMaterial({
        color: cover.endpaperColor,
        roughness: 0.95,
        normalMap: fibres,
        normalScale: new Vector2(0.25, 0.25),
        side: DoubleSide,
      }),
    );
    this.textures.push(weave);

    // Around the spine the outside of the jacket carries on from the panels; its share of the panel
    // artwork is that of the groove.
    const panel = boardReach(dimensions) - GROOVE;
    this.hingeShare = (GROOVE + 0.15) / (panel + GROOVE + 0.15);

    this.buildBoard(
      this.frontBoard,
      1,
      front,
      flap(cover.frontFlap, cover.front, 1),
      cloth,
      endpaper,
    );
    this.buildBoard(this.backBoard, -1, back, flap(cover.backFlap, cover.back, 0), cloth, endpaper);
    this.frontHinge = new Mesh(new StripGeometry(HINGE_POINTS, length), front);
    this.spine = new Mesh(new StripGeometry(SPINE_POINTS, length), spine);
    this.backHinge = new Mesh(new StripGeometry(HINGE_POINTS, length), back);
    // Seen only from within the hollow back, which gets little light.
    const shaded = this.keep(cloth.clone());
    shaded.color.multiplyScalar(0.4);
    // The case lies just under pages and endpapers. Pushing it back in depth, more so where it is
    // seen edge-on, keeps it from glinting through them.
    for (const material of [front, back, spine, cloth, shaded]) {
      material.polygonOffset = true;
      material.polygonOffsetFactor = material.polygonOffsetUnits = 1;
    }
    this.clothSpine = new Mesh(new StripGeometry(SPINE_POINTS, length - 0.02), shaded);
    this.lining = new Mesh(new StripGeometry(SPINE_POINTS, dimensions.pageHeight - 0.02), shaded);
    this.add(
      this.frontBoard,
      this.backBoard,
      this.frontHinge,
      this.spine,
      this.backHinge,
      this.clothSpine,
      this.lining,
    );
    if (hasBoards(dimensions)) {
      const silk = headbandTexture(cover.clothColor);
      silk.repeat.set(4, 1);
      this.textures.push(silk);
      this.headbands = new Mesh(
        headbandGeometry(),
        this.keep(new MeshStandardMaterial({ map: silk, roughness: 0.6 })),
      );
      this.add(this.headbands);
    } else {
      this.staples = new Mesh(
        stapleGeometry(dimensions.pageHeight),
        this.keep(new MeshStandardMaterial({ color: '#c4c3bf', metalness: 0.9, roughness: 0.34 })),
      );
      this.add(this.staples);
    }
    this.traverse((object: Object3D) => {
      if (!(object instanceof Mesh)) return;
      object.castShadow = object.receiveShadow = true;
      object.customDepthMaterial = shadow;
    });
  }

  update(pose: BookPose): void {
    this.frontBoard.position.set(pose.leftHingeX, pose.leftHingeY, 0);
    this.frontBoard.rotation.z = pose.leftBoardAngle;
    this.backBoard.position.set(pose.rightHingeX, pose.rightHingeY, 0);
    this.backBoard.rotation.z = pose.rightBoardAngle;
    this.updateSpine(pose);
    this.updateStitching(pose);
  }

  dispose(): void {
    this.traverse((object: Object3D) => {
      if (object instanceof Mesh) object.geometry.dispose();
    });
    for (const texture of this.textures) texture.dispose();
    for (const material of this.materials) material.dispose();
  }

  private keep<M extends Material>(material: M): M {
    this.materials.push(material);
    return material;
  }

  /** `out` is the direction of the board's outer face along its local y. */
  private buildBoard(
    group: Group,
    out: 1 | -1,
    art: Material,
    flapArt: Material,
    cloth: Material,
    endpaper: Material,
  ): void {
    const d = this.dimensions;
    const b = d.boardThickness;
    const reach = boardReach(d);
    const length = d.pageHeight + 2 * d.boardSquare;

    const boarded = hasBoards(d);
    // Card runs right up to the fold.
    const from = boarded ? GROOVE : 0;
    const board = new Mesh(
      new RoundedBoxGeometry(reach - from, b - SINK, length, 2, Math.min(0.05, (b - SINK) * 0.4)),
      boarded ? cloth : endpaper,
    );
    if (boarded) chamferJoint(board.geometry, -out);
    projectUvs(board.geometry);
    board.position.set((reach + from) / 2, (out * (b + SINK)) / 2, 0);

    // The endpaper runs from the gutter across the joint and stops short of the board's edges.
    const paperWidth = reach - (boarded ? 0.35 : 0.02);
    const paper = new Mesh(new PlaneGeometry(paperWidth, length - (boarded ? 0.7 : 0)), endpaper);
    paper.rotation.x = (out * Math.PI) / 2;
    paper.position.set(paperWidth / 2, 0, 0);

    // Outside, round the fore-edge and in again; the artwork gives way to the flap halfway round.
    const e = JACKET_OFFSET;
    const corner = Math.min(0.05, b / 2);
    const around = (y: number, sign: 1 | -1, i: number): [number, number] => {
      const angle = (Math.PI / 2) * (i / 9);
      return [
        reach - corner + (corner + e) * Math.cos(angle),
        y + sign * (corner + e) * Math.sin(angle),
      ];
    };
    const outer = new StripGeometry(12, length);
    const wrap: [number, number][] = [[GROOVE, b + e]];
    for (let i = 9; i >= 0; i--) wrap.push(around(b - corner, 1, i));
    wrap.push([reach + e, b / 2]);
    const flap = new StripGeometry(12, length);
    const fold: [number, number][] = [[reach + e, b / 2]];
    for (let i = 0; i < 10; i++) fold.push(around(corner, -1, i));
    // A jacket has flaps; the cover of a pamphlet ends at the fore-edge.
    fold.push([reach - (boarded ? FLAP_WIDTH : corner), -e]);

    // The back board is traversed the other way round, so that normals still face outward.
    const place = (strip: StripGeometry, path: [number, number][]) => {
      const points = out === 1 ? path : path.slice().reverse();
      points.forEach(([x, y], i) => strip.outline.set([x, y * out], i * 2));
    };
    place(outer, wrap);
    place(flap, fold);
    // Front art has the spine on its left, back art on its right.
    if (out === 1) outer.refresh(this.hingeShare, 1);
    else outer.refresh(0, 1 - this.hingeShare);
    flap.refresh();
    group.add(board, paper, new Mesh(outer, art), new Mesh(flap, flapArt));
  }

  private updateSpine(pose: BookPose): void {
    const d = this.dimensions;
    const c = this.control;
    const spineX = -Math.sin(pose.tilt);
    const spineY = -Math.cos(pose.tilt);
    const outer = d.boardThickness + JACKET_OFFSET;
    const boarded = hasBoards(d);

    // Front board: outward is +90° from its direction; back board: -90°.
    const fx = Math.cos(pose.leftBoardAngle);
    const fy = Math.sin(pose.leftBoardAngle);
    const bx = Math.cos(pose.rightBoardAngle);
    const by = Math.sin(pose.rightBoardAngle);
    const corner = (hx: number, hy: number, ox: number, oy: number, at: number) => {
      if (!boarded) {
        c[at] = hx + ox * outer;
        c[at + 1] = hy + oy * outer;
        return;
      }
      const x = ox * outer + spineX * outer * 0.8;
      const y = oy * outer + spineY * outer * 0.8;
      const scale = outer / Math.max(outer, Math.hypot(x, y) * 0.86);
      c[at] = hx + x * scale;
      c[at + 1] = hy + y * scale;
    };
    c[0] = pose.leftHingeX + fx * GROOVE - fy * outer;
    c[1] = pose.leftHingeY + fy * GROOVE + fx * outer;
    corner(pose.leftHingeX, pose.leftHingeY, -fy, fx, 4);
    corner(pose.rightHingeX, pose.rightHingeY, by, -bx, 8);
    c[12] = pose.rightHingeX + bx * GROOVE + by * outer;
    c[13] = pose.rightHingeY + by * GROOVE - bx * outer;
    // The French groove: the jacket sags a little between board and shoulder.
    const sag = boarded ? 0.09 : 0;
    c[2] = (c[0]! + c[4]!) / 2 + fy * sag;
    c[3] = (c[1]! + c[5]!) / 2 - fx * sag;
    c[10] = (c[8]! + c[12]!) / 2 - by * sag;
    c[11] = (c[9]! + c[13]!) / 2 + bx * sag;
    const upright = Math.sin(pose.tilt) ** 2;
    const round = boarded ? 0.3 : FOLD_ROUND * (blockThickness(d) + 2 * outer);
    const bulge = round * upright;
    c[6] = (c[4]! + c[8]!) / 2 + spineX * bulge;
    c[7] = (c[5]! + c[9]!) / 2 + spineY * bulge;

    // Every strip runs from the back board round to the front, so that normals face outward.
    this.sampleHinge(this.frontHinge.geometry, 0);
    this.frontHinge.geometry.refresh(0, this.hingeShare);
    this.sampleSpine(this.spine.geometry, 0);
    this.spine.geometry.refresh();
    this.sampleSpine(this.clothSpine.geometry, 0.05);
    this.clothSpine.geometry.refresh();
    this.sampleHinge(this.backHinge.geometry, 8);
    this.backHinge.geometry.refresh(1 - this.hingeShare, 1);

    const lining = this.lining.geometry;
    for (let i = 0; i < SPINE_POINTS; i++) {
      // Stops short of the visible pages, through whose gutter its edge would glint.
      spinePoint(d, pose, 0.03 + (0.94 * i) / (SPINE_POINTS - 1), this.point);
      lining.outline[i * 2] = this.point.x + spineX * 0.015;
      lining.outline[i * 2 + 1] = this.point.y + spineY * 0.015;
    }
    lining.refresh();
  }

  /** Three control points from `at`, as a quadratic curve through the middle one. */
  private sampleHinge(strip: StripGeometry, at: number): void {
    const c = this.control;
    for (let i = 0; i < HINGE_POINTS; i++) {
      const t = 1 - i / (HINGE_POINTS - 1);
      for (let axis = 0; axis < 2; axis++) {
        const a = c[at + axis]!;
        const m = c[at + 2 + axis]!;
        const b = c[at + 4 + axis]!;
        strip.outline[i * 2 + axis] =
          a * (1 - t) * (1 - 2 * t) + 4 * m * t * (1 - t) + b * t * (2 * t - 1);
      }
      strip.outline[i * 2 + 1] = Math.max(0.012, strip.outline[i * 2 + 1]!);
    }
  }

  /** The rounded back, between the two shoulders. `inset` moves it toward the block. */
  private sampleSpine(strip: StripGeometry, inset: number): void {
    const c = this.control;
    const ax = c[4]!;
    const ay = c[5]!;
    const bx = c[8]!;
    const by = c[9]!;
    const bulgeX = c[6]! - (ax + bx) / 2;
    const bulgeY = c[7]! - (ay + by) / 2;
    const chord = Math.hypot(bx - ax, by - ay) || 1;
    const inX = -(by - ay) / chord;
    const inY = (bx - ax) / chord;
    for (let i = 0; i < SPINE_POINTS; i++) {
      const t = 1 - i / (SPINE_POINTS - 1);
      // Fuller than a parabola, so that the shoulders turn the corner instead of coming to a ridge.
      const arch = (1 - (2 * t - 1) ** 4) * 0.6 + 4 * t * (1 - t) * 0.4;
      strip.outline[i * 2] = ax + (bx - ax) * t + bulgeX * arch + inX * inset;
      strip.outline[i * 2 + 1] = Math.max(
        0.012 + inset * 0.5,
        ay + (by - ay) * t + bulgeY * arch + inY * inset,
      );
    }
  }

  private updateStitching(pose: BookPose): void {
    this.staples?.position.set(this.control[6]!, this.control[7]!, 0);
    if (!this.headbands) return;
    const position = this.headbands.geometry.attributes.position as BufferAttribute;
    const normal = this.headbands.geometry.attributes.normal as BufferAttribute;
    const nx = Math.sin(pose.tilt);
    const ny = Math.cos(pose.tilt);
    const half = this.dimensions.pageHeight / 2;
    for (let i = 0; i < HEADBAND_RINGS; i++) {
      spinePoint(this.dimensions, pose, 0.02 + (0.96 * i) / (HEADBAND_RINGS - 1), this.point);
      for (let k = 0; k < HEADBAND_SIDES; k++) {
        const angle = (2 * Math.PI * k) / (HEADBAND_SIDES - 1);
        const across = Math.cos(angle);
        const along = Math.sin(angle);
        for (let end = 0; end < 2; end++) {
          const o = (end * HEADBAND_RINGS + i) * HEADBAND_SIDES + k;
          position.setXYZ(
            o,
            this.point.x + nx * across * HEADBAND_RADIUS,
            this.point.y + ny * across * HEADBAND_RADIUS,
            (end === 0 ? -1 : 1) * (half + 0.03) + along * HEADBAND_RADIUS,
          );
          normal.setXYZ(o, nx * across, ny * across, along);
        }
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
    this.headbands.geometry.computeBoundingSphere();
  }
}

/** Average colour of the strip along one side of an image. */
function edgeColor(image: CoverArt['front'], side: 0 | 1): Color {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 16;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const strip = Math.max(1, Math.round(image.width * 0.03));
  context.drawImage(image, side * (image.width - strip), 0, strip, image.height, 0, 0, 1, 16);
  const { data } = context.getImageData(0, 0, 1, 16);
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i++) if (i % 4 < 3) sum[i % 4]! += data[i]! / 16 / 255;
  return new Color().setRGB(sum[0]!, sum[1]!, sum[2]!, SRGBColorSpace);
}

/**
 * Bevels the inner edge of a board along the joint, where the endpaper bends over it. `inner` is the
 * sign of the inner face's normal along y.
 */
function chamferJoint(geometry: BufferGeometry, inner: number): void {
  const { position } = geometry.attributes;
  geometry.computeBoundingBox();
  const joint = geometry.boundingBox!.min.x;
  for (let i = 0; i < position!.count; i++) {
    const y = position!.getY(i);
    if (position!.getX(i) < joint + 0.1 && y * inner > 0) position!.setY(i, y - inner * 0.1);
  }
}

/** Lays the texture on every face in centimetres, whatever its proportions. */
function projectUvs(geometry: BufferGeometry): void {
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position!.count; i++) {
    const nx = Math.abs(normal!.getX(i));
    const ny = Math.abs(normal!.getY(i));
    const nz = Math.abs(normal!.getZ(i));
    const x = position!.getX(i);
    const y = position!.getY(i);
    const z = position!.getZ(i);
    if (ny >= nx && ny >= nz) uv!.setXY(i, x, z);
    else if (nx >= nz) uv!.setXY(i, z, y);
    else uv!.setXY(i, x, y);
  }
}

/** Two wires along z, on the fold. */
function stapleGeometry(height: number): BufferGeometry {
  const wire = (z: number) =>
    new CapsuleGeometry(STAPLE.radius, STAPLE.length - 2 * STAPLE.radius, 2, 6)
      .rotateX(Math.PI / 2)
      .translate(0, 0, z);
  const parts = [wire(-STAPLE.at * height), wire(STAPLE.at * height)];
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

function headbandGeometry(): BufferGeometry {
  const count = 2 * HEADBAND_RINGS * HEADBAND_SIDES;
  const uv = new Float32Array(count * 2);
  const index: number[] = [];
  for (let end = 0; end < 2; end++) {
    for (let i = 0; i < HEADBAND_RINGS; i++) {
      for (let k = 0; k < HEADBAND_SIDES; k++) {
        const o = (end * HEADBAND_RINGS + i) * HEADBAND_SIDES + k;
        uv[o * 2] = i / (HEADBAND_RINGS - 1);
        uv[o * 2 + 1] = k / (HEADBAND_SIDES - 1);
        if (i === HEADBAND_RINGS - 1 || k === HEADBAND_SIDES - 1) continue;
        const next = o + HEADBAND_SIDES;
        index.push(o, next, o + 1, o + 1, next, next + 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}
