import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { embeddedImages } from './images.ts';
import { CANDLE } from './layout.ts';

const PROPS_URL = new URL('../assets/props.glb', import.meta.url).href;
const CM_PER_METRE = 100;

/** A few things a reader keeps at hand, all clear of the 45 x 35 cm in front of the chair. */
export class Props extends Group {
  readonly flame = createFlame();

  constructor() {
    super();
    this.flame.position.set(CANDLE.x, CANDLE.wickY, CANDLE.z);
    this.add(this.flame);
  }

  async load(): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(embeddedImages);
    const { scene } = await loader.loadAsync(PROPS_URL);
    const take = (name: string): Group => {
      const model = scene.getObjectByName(name);
      if (!model) throw new Error(`props.glb has no "${name}"`);
      const holder = new Group();
      holder.name = name;
      holder.add(model);
      holder.scale.setScalar(CM_PER_METRE);
      this.add(holder);
      return holder;
    };

    const candlestick = take('candlestick');
    candlestick.position.set(CANDLE.x, 0, CANDLE.z);
    candlestick.scale.multiplyScalar(CANDLE.scale);

    const saucer = take('saucer');
    saucer.position.set(-35, 0.1, -17);
    const cup = take('teacup');
    cup.position.set(-35, 0.55, -17);
    cup.rotation.y = -2.2;
    const tea = new Mesh(
      new CircleGeometry(4.35, 40),
      new MeshPhysicalMaterial({ color: new Color(0.13, 0.035, 0.008), roughness: 0.06 }),
    );
    tea.rotation.x = -Math.PI / 2;
    tea.position.set(-35, 5.9, -17);
    tea.receiveShadow = true;
    this.add(tea);

    // Three volumes lying flat, spines toward the reader.
    let height = 0;
    const stack: [string, number, number, number][] = [
      ['volume_c', 3.56, -46, 0.1],
      ['volume_b', 3.53, -45, -0.07],
      ['volume_a', 3.26, -46.5, 0.2],
    ];
    for (const [name, thickness, x, turn] of stack) {
      const volume = take(name);
      volume.rotation.set(0, turn, Math.PI / 2, 'YXZ');
      volume.position.set(x + 12, height + thickness / 2, -36);
      height += thickness;
    }

    const spectacles = take('spectacles');
    spectacles.position.set(33, 2.25, 7);
    spectacles.rotation.set(0, -0.5, 0);

    const watch = take('pocket_watch');
    watch.rotation.set(-Math.PI / 2, 0, 0.5);
    watch.position.set(-31, 0.8, 7);

    this.traverse((object: Object3D) => {
      if (!(object instanceof Mesh) || object === this.flame) return;
      const material = object.material;
      const isGlass = material instanceof MeshStandardMaterial && material.name.endsWith('_glass');
      object.castShadow = !isGlass && object !== tea;
      object.receiveShadow = true;
      if (isGlass) {
        object.material = new MeshPhysicalMaterial({
          name: material.name,
          color: 0xffffff,
          roughness: 0.04,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
        });
        material.dispose();
      }
    });
  }

  dispose(): void {
    this.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      const material = object.material as MeshStandardMaterial;
      material.map?.dispose();
      material.normalMap?.dispose();
      material.roughnessMap?.dispose();
      material.dispose();
    });
  }
}

/** A candle flame on a quad that turns to face the eye. `level` runs from out (0) to lit (1). */
function createFlame(): Mesh<PlaneGeometry, ShaderMaterial> {
  const geometry = new PlaneGeometry(4, 6);
  geometry.translate(0, 1.6, 0);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { level: { value: 0 }, sway: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float sway;
      varying vec2 vAt;
      void main() {
        vAt = position.xy;
        vec4 view = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float bend = sway * max(position.y, 0.0) * max(position.y, 0.0) * 0.05;
        gl_Position = projectionMatrix * (view + vec4(position.x + bend, position.y, 0.6, 0.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform float level;
      varying vec2 vAt;
      void main() {
        float tall = 2.7 * level + 0.001;
        float h = clamp(vAt.y / tall, 0.0, 1.0);
        // A teardrop: widest a quarter of the way up, drawn to a point.
        float width = 0.46 * pow(h + 0.06, 0.42) * pow(1.0 - h, 0.75) * 1.75;
        float edge = abs(vAt.x) - width;
        float body = smoothstep(0.1, -0.16, edge) * step(-0.05, vAt.y) * step(vAt.y, tall);
        vec3 core = mix(vec3(0.25, 0.32, 0.9) * 0.6, vec3(6.0, 3.4, 1.25), smoothstep(0.03, 0.34, h));
        float halo = exp(-dot(vAt - vec2(0.0, 1.0), vAt - vec2(0.0, 1.0)) * 1.1);
        gl_FragColor = vec4((core * body + vec3(1.0, 0.42, 0.12) * halo * 0.35) * level, 1.0);
      }`,
  });
  const flame = new Mesh(geometry, material);
  flame.name = 'flame';
  flame.frustumCulled = false;
  flame.renderOrder = 9;
  flame.visible = false;
  return flame;
}
