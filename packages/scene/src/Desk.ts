import { Color, Mesh, MeshPhysicalMaterial, type Texture, type WebGLRenderer } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { loadTexture } from './images.ts';
import { DESK } from './layout.ts';

const COLOR_URL = new URL('../assets/desk-color.webp', import.meta.url).href;
const NORMAL_URL = new URL('../assets/desk-normal.webp', import.meta.url).href;
const ROUGHNESS_URL = new URL('../assets/desk-roughness.webp', import.meta.url).href;

/** The desk top. One photograph covers all of it, so the grain never repeats. */
export class Desk extends Mesh<RoundedBoxGeometry, MeshPhysicalMaterial> {
  constructor() {
    const { width, depth, thickness, centerZ } = DESK;
    const geometry = new RoundedBoxGeometry(width, thickness, depth, 5, 0.7);
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < position.count; i++) {
      // Seen from above, with the edges continuing the figure of the top as solid timber does.
      const drop = thickness / 2 - position.getY(i);
      const front = position.getZ(i) + Math.sign(position.getZ(i)) * drop;
      uv.setXY(i, position.getX(i) / width + 0.5, 0.5 - front / (depth + 2 * thickness));
    }
    geometry.translate(0, -thickness / 2, centerZ);
    super(
      geometry,
      new MeshPhysicalMaterial({
        color: new Color(0.62, 0.55, 0.45),
        roughness: 1.3,
        specularIntensity: 0.3,
        clearcoat: 0.12,
        clearcoatRoughness: 0.3,
      }),
    );
    this.material.normalScale.setScalar(0.8);
    this.receiveShadow = true;
    this.castShadow = true;
  }

  /** @param renderer sends the pictures to its graphics card at once, whole */
  async load(renderer?: WebGLRenderer): Promise<void> {
    const load = async (url: string): Promise<Texture> => {
      const texture = await loadTexture(url);
      texture.anisotropy = 8;
      renderer?.initTexture(texture);
      return texture;
    };
    const [map, normalMap, roughnessMap] = await Promise.all([
      load(COLOR_URL),
      load(NORMAL_URL),
      load(ROUGHNESS_URL),
    ]);
    // The values of `map` are used as they are, without a colour space; the colour of the material allows for that.
    Object.assign(this.material, { map, normalMap, roughnessMap });
    this.material.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.normalMap?.dispose();
    this.material.roughnessMap?.dispose();
    this.material.dispose();
  }
}
