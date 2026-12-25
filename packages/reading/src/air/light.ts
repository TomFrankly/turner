import { captureEnvironment } from '@turner/scene/warm-up';
import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';

/** Half the side of the volume that casts shadows, cm: an open book with a page standing up. */
const REACH = 27;

const DAYLIGHT = new Color(1, 0.94, 0.86);
const WHITE = new Color(1, 1, 1);
const tinted = new Color();

/** A large soft window up and to the left, and what it reflects from a quiet, warm room. */
export class ReadingLight extends Group {
  readonly environment: Texture;
  readonly #key = new DirectionalLight(DAYLIGHT, 1);
  readonly #release: () => void;

  constructor(renderer: WebGLRenderer) {
    super();
    const key = this.#key;
    key.position.set(-34, 52, -26);
    key.castShadow = true;
    const { shadow } = key;
    shadow.mapSize.set(2048, 2048);
    shadow.radius = 5;
    shadow.bias = -0.0009;
    shadow.normalBias = 0.01;
    Object.assign(shadow.camera, {
      left: -REACH,
      right: REACH,
      top: REACH,
      bottom: -REACH,
      near: 15,
      far: 130,
    });
    this.add(key, key.target);

    const target = bake(renderer);
    this.environment = target.texture;
    this.#release = () => target.dispose();
  }

  /** From 0, dark, to 1. A white page facing the light at 1 shows as nine tenths of white. */
  set level(level: number) {
    this.#key.intensity = 2.0 * level;
  }

  tint(by: Color, share: number): void {
    this.#key.color.copy(DAYLIGHT).multiply(tinted.lerpColors(WHITE, by, share));
  }

  dispose(): void {
    this.#key.dispose();
    this.#release();
  }
}

/** Reflections and fill: a wide ceiling light over darker walls. */
function bake(renderer: WebGLRenderer) {
  const scene = new Scene();
  const box = new BoxGeometry();
  const materials: MeshBasicMaterial[] = [];
  const place = (color: Color, size: number[], at: number[], inside = false) => {
    const material = new MeshBasicMaterial({ color });
    if (inside) material.side = BackSide;
    materials.push(material);
    const mesh = new Mesh(box, material);
    mesh.scale.fromArray(size);
    mesh.position.fromArray(at);
    scene.add(mesh);
  };
  place(new Color(0.36, 0.33, 0.3), [20, 12, 20], [0, 0, 0], true);
  place(new Color(3.4, 3.1, 2.7), [9, 0.2, 7], [-3, 5.6, -2]);
  place(new Color(2.2, 2.3, 2.5), [0.2, 5, 9], [-9.6, 1, 0]);
  const target = captureEnvironment(renderer, scene, { sigma: 0.03, size: 128 });
  box.dispose();
  for (const material of materials) material.dispose();
  return target;
}

/** The scene of a book in the air. One can serve many books after each other. */
export class AirScene extends Scene {
  readonly light: ReadingLight;

  constructor(renderer: WebGLRenderer) {
    super();
    this.light = new ReadingLight(renderer);
    this.environment = this.light.environment;
    this.add(this.light);
  }

  dispose(): void {
    this.light.dispose();
  }
}
