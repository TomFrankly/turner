import type { BookDimensions, CoverArt } from '@turner/core';
import { boundEdge, COVER_CORNER, coilOf, coverOffset, holeAt } from '@turner/cover/notebook-size';
import {
  type Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Path,
  Shape,
  type Material,
  type Object3D,
  type Raycaster,
  type Texture,
  type Vector3,
} from 'three';
import { textureOf } from './artwork.ts';
import { wireAt } from './coil.ts';
import { solidShadow } from './materials.ts';
import { boardReach, type BookPose } from './pose.ts';

/** What a notebook is made of. `designNotebook` and `paintNotebook` of `@turner/cover` supply it. */
export interface NotebookArt {
  /** The front as it is to be seen, the coil on its left. */
  front: CoverArt['front'];
  /** CSS colours of the covers, of their insides, and of the coil. */
  plastic: string;
  inside: string;
  coil: string;
}

const WHITE = new Color('#ffffff');
/** Points round each turn of the coil, and round the wire. */
const TURN_POINTS = 32;
const WIRE_SIDES = 10;

/**
 * Two plastic covers and the coil that they turn on. The origin of either board is the axis of the coil, with x
 * towards the fore-edge.
 */
export class CoilBinding extends Group {
  readonly frontBoard = new Group();
  readonly backBoard = new Group();
  private readonly coil: Mesh;
  private readonly front: Mesh;
  private readonly map: Texture;
  private readonly outside: MeshPhysicalMaterial;
  private readonly inside: MeshPhysicalMaterial;
  private readonly rim: MeshPhysicalMaterial;
  private readonly wire: MeshStandardMaterial;
  private readonly materials: Material[] = [];

  constructor(dimensions: BookDimensions, art: NotebookArt) {
    super();
    this.map = textureOf(art.front);
    const printed = this.plastic(this.map);
    const outside = (this.outside = this.plastic());
    const inside = (this.inside = this.plastic());
    // Pages lie close above it, and it must not glint through where it is seen edge-on. The outside lies just as close to
    // them, but over them, and has to stay there.
    inside.polygonOffset = true;
    inside.polygonOffsetFactor = inside.polygonOffsetUnits = 1;
    const rim = (this.rim = this.plastic());
    // Drawn PVC: a soft, broad highlight on a body that light enters a little way.
    this.wire = this.keep(new MeshStandardMaterial({ roughness: 0.52, metalness: 0 }));
    this.dye(art);
    const offset = coverOffset(dimensions);
    const thickness = dimensions.boardThickness;
    // Faces of the extruded sheet: lower, upper, rim.
    const front = (this.front = new Mesh(coverGeometry(dimensions, 1), [inside, printed, rim]));
    front.position.set(boundEdge(dimensions, offset), offset - thickness, 0);
    const back = new Mesh(coverGeometry(dimensions, -1), [outside, inside, rim]);
    back.position.set(boundEdge(dimensions, offset), -offset, 0);
    this.frontBoard.add(front);
    this.backBoard.add(back);
    this.coil = new Mesh(coilGeometry(dimensions), this.wire);
    this.add(this.frontBoard, this.backBoard, this.coil);
    const shadow = this.keep(solidShadow());
    for (const mesh of [front, back, this.coil]) {
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.customDepthMaterial = shadow;
    }
  }

  /** Shows its artwork again after that has been changed: other colours, and other marks on the canvas of its front. */
  redress(art: NotebookArt): void {
    this.dye(art);
    this.map.needsUpdate = true;
  }

  /**
   * The place on the front that a ray meets first, as shares of its width and height from the upper left corner, or null
   * beside it.
   */
  pointOnFront(raycaster: Raycaster): { x: number; y: number } | null {
    this.updateWorldMatrix(true, true);
    const [hit] = raycaster.intersectObject(this.front, false);
    return hit?.face && hit.uv && hit.face.normal.y > 0.5 ? { x: hit.uv.x, y: hit.uv.y } : null;
  }

  /** The same place in world space. */
  placeOnFront({ x, y }: { x: number; y: number }, out: Vector3): Vector3 {
    this.updateWorldMatrix(true, true);
    const { min, max } = this.front.geometry.boundingBox ?? boundsOf(this.front.geometry);
    out.set(x * max.x, max.y, min.z + y * (max.z - min.z));
    return this.front.localToWorld(out);
  }

  update(pose: BookPose): void {
    this.frontBoard.position.set(pose.leftHingeX, pose.leftHingeY, 0);
    this.frontBoard.rotation.z = pose.leftBoardAngle;
    this.backBoard.position.set(pose.rightHingeX, pose.rightHingeY, 0);
    this.backBoard.rotation.z = pose.rightBoardAngle;
    this.coil.position.set(pose.gutterX, pose.gutterY, 0);
  }

  dispose(): void {
    this.traverse((object: Object3D) => {
      if (object instanceof Mesh) object.geometry.dispose();
    });
    this.map.dispose();
    for (const material of this.materials) material.dispose();
  }

  private keep<M extends Material>(material: M): M {
    this.materials.push(material);
    return material;
  }

  private dye({ plastic, inside, coil }: NotebookArt): void {
    this.outside.color.set(plastic);
    this.inside.color.set(inside);
    this.wire.color.set(coil);
    // Light that has entered a coloured sheet comes out at its edges.
    this.rim.color.set(plastic).lerp(WHITE, 0.2);
    this.rim.emissive.copy(this.rim.color).multiplyScalar(0.12);
  }

  private plastic(map: Texture | null = null): MeshPhysicalMaterial {
    return this.keep(
      new MeshPhysicalMaterial({
        map,
        // Matt sheet: a polished one pales all over when it is tilted under a wide light.
        roughness: 0.52,
        specularIntensity: 0.4,
      }),
    );
  }
}

function boundsOf(geometry: BufferGeometry): Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
}

/**
 * A punched sheet with rounded corners at the fore-edge, from x = 0 at the bound edge and y = 0 upwards.
 * Artwork on its upper side has the spine on its left if `side` is 1; on the lower side of a back, on its right.
 */
function coverGeometry(d: BookDimensions, side: 1 | -1): BufferGeometry {
  const width = boardReach(d);
  const half = d.pageHeight / 2 + d.boardSquare;
  const r = COVER_CORNER;
  const sheet = new Shape();
  sheet.moveTo(r, -half);
  for (const [x, y, from] of [
    [width - r, -half + r, -0.5],
    [width - r, half - r, 0],
    [r, half - r, 0.5],
    [r, -half + r, 1],
  ] as const) {
    sheet.absarc(x, y, r, from * Math.PI, (from + 0.5) * Math.PI, false);
  }
  const coil = coilOf(d);
  for (let i = 0; i < coil.holes; i++) {
    const hole = new Path();
    hole.absellipse(
      coil.inset,
      holeAt(coil, i),
      coil.hole.width / 2,
      coil.hole.height / 2,
      0,
      2 * Math.PI,
      true,
    );
    sheet.holes.push(hole);
  }
  const geometry = new ExtrudeGeometry(sheet, {
    depth: d.boardThickness,
    bevelEnabled: false,
    curveSegments: 6,
  });
  // The plane of the drawing becomes that of the sheet, with its foot towards +z.
  geometry.rotateX(-Math.PI / 2);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position!.count; i++) {
    const u = position!.getX(i) / width;
    uv!.setXY(i, side === 1 ? u : 1 - u, position!.getZ(i) / (2 * half) + 0.5);
  }
  const [faces, rim] = geometry.groups as [{ count: number }, { start: number; count: number }];
  geometry.clearGroups();
  geometry.addGroup(0, faces.count / 2, 0);
  geometry.addGroup(faces.count / 2, faces.count / 2, 1);
  geometry.addGroup(rim.start, rim.count, 2);
  return geometry;
}

function coilGeometry(d: BookDimensions): BufferGeometry {
  const { holes, wire } = coilOf(d);
  // Its ends are cut off underneath, short of half a turn more, which would stick out at head and foot.
  const cut = TURN_POINTS / 8;
  const rings = holes * TURN_POINTS + 1 - 2 * cut;
  const position = new Float32Array((rings * WIRE_SIDES + 2) * 3);
  const normal = new Float32Array(position.length);
  const index: number[] = [];
  const point = { x: 0, y: 0, z: 0 };
  const next = { x: 0, y: 0, z: 0 };
  const at = (place: number, out: typeof point) => {
    const ring = place + cut;
    const hole = Math.min(holes - 1, Math.floor(ring / TURN_POINTS));
    const turn = (ring - hole * TURN_POINTS) / TURN_POINTS;
    wireAt(d, hole, (turn - 0.25) * 2 * Math.PI, out);
    return (turn - 0.25) * 2 * Math.PI;
  };
  for (let ring = 0; ring < rings; ring++) {
    at(Math.max(0, ring - 0.5), next);
    const { x, y, z } = next;
    at(Math.min(rings - 1, ring + 0.5), next);
    const length = Math.hypot(next.x - x, next.y - y, next.z - z);
    const tx = (next.x - x) / length;
    const ty = (next.y - y) / length;
    const tz = (next.z - z) / length;
    const angle = at(ring, point);
    const [ox, oy] = [Math.cos(angle), Math.sin(angle)];
    // Across the wire and across the radius.
    const [bx, by, bz] = [-tz * oy, tz * ox, tx * oy - ty * ox];
    for (let k = 0; k < WIRE_SIDES; k++) {
      const turn = (2 * Math.PI * k) / WIRE_SIDES;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const n = [c * ox + s * bx, c * oy + s * by, s * bz];
      const o = ring * WIRE_SIDES + k;
      normal.set(n, o * 3);
      position.set([point.x + wire * n[0]!, point.y + wire * n[1]!, point.z + wire * n[2]!], o * 3);
      if (ring === rings - 1) continue;
      const a = o;
      const b = ring * WIRE_SIDES + ((k + 1) % WIRE_SIDES);
      index.push(a, b, a + WIRE_SIDES, a + WIRE_SIDES, b, b + WIRE_SIDES);
    }
    if (ring > 0 && ring < rings - 1) continue;
    // The wire is cut off square.
    const end = rings * WIRE_SIDES + (ring === 0 ? 0 : 1);
    const out = ring === 0 ? -1 : 1;
    position.set([point.x, point.y, point.z], end * 3);
    normal.set([tx * out, ty * out, tz * out], end * 3);
    for (let k = 0; k < WIRE_SIDES; k++) {
      const a = ring * WIRE_SIDES + k;
      const b = ring * WIRE_SIDES + ((k + 1) % WIRE_SIDES);
      index.push(end, ...(ring === 0 ? [b, a] : [a, b]));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}
