import type { BookExtent, CameraPose, PageSide, StudyView } from '@turner/scene/rig';
import {
  Color,
  type Matrix4,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  type WebGLRenderer,
} from 'three';

/** What directs the reader's eye at a book on a desk. `Study` from `@turner/scene` is one. */
export interface Views {
  readonly view: StudyView;
  setView(view: StudyView, options?: { immediate?: boolean; side?: PageSide }): void;
  setBookExtent(extent: BookExtent): void;
  /** Whether the host's scene looks from here as it did in its last picture, all but the book. Asked once a frame. */
  readonly still?: boolean;
  /** Stand down while the pointer has hold of the book. */
  readonly controls: { enabled: boolean };
  /** Take the camera over from, and hand it back to, whatever showed the shelf. */
  arriveFrom?(pose: CameraPose, seconds: number): void;
  leaveTo?(pose: CameraPose, seconds: number): void;
}

/** The part of a page that a session is given to work with. It owns none of it. */
export interface ReadingHost {
  renderer: WebGLRenderer;
  /** What the book is seen through on a desk; in the air, what it floats before. */
  camera: PerspectiveCamera;
  /** Receives the pointer. Its size is the size of the picture. */
  element: HTMLElement;
  /** For a desk: where the book goes. Its origin is the middle of the open book, on the desk top. */
  anchor?: Object3D;
  views?: Views;
  /**
   * The host draws the closed book itself while it is away, in the same place. Close to that end of its way
   * the one dissolves into the other, which hides small differences of light and material. For now this is
   * done in the air only.
   */
  standIn?: boolean;
  /**
   * In the air, the light that falls on the book while it is still away: its strength and tint, of which 1 and
   * white are those of an afternoon indoors. Read in every step.
   */
  lightAway?: () => { level: number; color: Color };
}

/** Share of the way over which a book and its stand-in dissolve into each other. */
export const DISSOLVE = 0.12;

/** How a stage stands with the book at a given moment. */
export interface StageCue {
  /** 0 with the book away on its shelf, 1 with it here. */
  presence: number;
  /** Of the present flight, the share between the book and its shelf. */
  distance: number;
  /** 0 shut, 1 open. */
  openness: number;
  /** Height of the closed book above where it rests, cm. */
  height: number;
  extent: BookExtent;
}

/** Where a book is read. */
export interface ReadingStage {
  readonly camera: PerspectiveCamera;
  /** Parent of the book. */
  readonly anchor: Object3D;
  readonly views: Views | undefined;
  /** A surface to be set down on, rather than hands. */
  readonly solid: boolean;
  /** Angle at which open boards are held, radians. */
  readonly cradle: number;
  /** From the host's world to the space of `anchor`, as of the last `step`. */
  fromWorld(out: Matrix4): Matrix4;
  arrive(seconds: number, camera?: CameraPose): void;
  leave(seconds: number, camera?: CameraPose): void;
  step(dt: number, cue: StageCue): void;
  /** Whether the host's own picture can be seen behind the book. */
  readonly needsHost: boolean;
  /** Whether `render` would draw the same again, for a book that has not changed. Of its own scene a host has to say so. */
  readonly still: boolean;
  /** Draws on top of the host's picture whatever the host does not draw itself. */
  render(): void;
  resize(): void;
  dispose(): void;
}

/** A desk in the host's own scene, lit and drawn by the host. */
export class DeskStage implements ReadingStage {
  readonly camera: PerspectiveCamera;
  readonly anchor: Object3D;
  readonly views: Views | undefined;
  readonly solid = true;
  readonly cradle = 0;
  readonly needsHost = true;
  readonly #shadow = new ContactShadow();
  /** Shown only for a book that has been put down; one that was always there never cast it. */
  #landed = 0;

  constructor(host: ReadingHost) {
    if (!host.anchor) throw new Error('Reading at a desk takes an anchor for the book.');
    this.camera = host.camera;
    this.anchor = host.anchor;
    this.views = host.views;
  }

  get still(): boolean {
    return this.#landed === 0 && this.views?.still === true;
  }

  fromWorld(out: Matrix4): Matrix4 {
    this.anchor.updateWorldMatrix(true, false);
    return out.copy(this.anchor.matrixWorld).invert();
  }

  arrive(seconds: number, camera?: CameraPose): void {
    this.#landed = 1;
    this.anchor.add(this.#shadow);
    if (camera) this.views?.arriveFrom?.(camera, seconds);
  }

  leave(seconds: number, camera?: CameraPose): void {
    this.#landed = 1;
    this.anchor.add(this.#shadow);
    if (camera) this.views?.leaveTo?.(camera, seconds);
  }

  step(dt: number, { height, openness, presence, extent }: StageCue): void {
    if (this.#landed === 0) return;
    // Once the pages are open the light of the room shades the book well enough by itself.
    if (openness > 0) this.#landed = Math.max(0, Math.min(this.#landed, 1 - openness));
    const near = presence > 0 ? Math.exp(-Math.max(0, height) / 5) : 0;
    this.#shadow.set(extent.pageWidth, extent.pageHeight, height, 0.5 * near * this.#landed);
    if (this.#landed === 0) this.#shadow.removeFromParent();
  }

  render(): void {}
  resize(): void {}

  dispose(): void {
    this.#shadow.removeFromParent();
    this.#shadow.geometry.dispose();
    this.#shadow.material.dispose();
  }
}

/** The shade under something close to a surface: a dark, blurred rectangle. */
export class ContactShadow extends Mesh<PlaneGeometry, ShaderMaterial> {
  constructor() {
    super(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        uniforms: {
          extent: { value: new Vector2(1, 1) },
          blur: { value: 1 },
          strength: { value: 0 },
          color: { value: new Color(0.02, 0.012, 0.008) },
        },
        vertexShader: /* glsl */ `
          uniform vec2 extent;
          uniform float blur;
          varying vec2 at;
          void main() {
            at = position.xy * 2.0 * (extent + 2.0 * blur);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec2 extent;
          uniform float blur;
          uniform float strength;
          uniform vec3 color;
          varying vec2 at;
          void main() {
            vec2 q = abs(at) - extent;
            float outside = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
            float shade = 1.0 - smoothstep(-blur, 2.0 * blur, outside);
            gl_FragColor = vec4(color, strength * shade * shade);
          }`,
      }),
    );
    this.rotation.x = -Math.PI / 2;
    this.position.y = 0.015;
    this.frustumCulled = false;
  }

  /** `width` and `depth` of what casts it, and its height above the surface, cm. */
  set(width: number, depth: number, height: number, strength: number): void {
    const { extent, blur, strength: level } = this.material.uniforms;
    extent!.value.set(width / 2, depth / 2);
    blur!.value = 0.5 + 0.35 * Math.max(0, height);
    level!.value = strength;
    this.visible = strength > 0.002;
  }
}
