import { Joiner } from '@turner/shelf/parts';
import { Group, InstancedMesh, Matrix4, type MeshStandardMaterial, SpotLight } from 'three';

/** cm */
const TOP = { width: 190, depth: 100, thickness: 3.4 } as const;
/** Of a lamp out of the picture, whose light falls from behind on the right: cm, and candela at this scale. */
const LAMP = { x: 46, y: 105, z: -52, intensity: 42_000 } as const;

/** A plain table top, its middle at the origin, in the light of a lamp. */
export class Table extends Group {
  private readonly top: InstancedMesh;
  private readonly lamp = new SpotLight('#ffe2b8', LAMP.intensity, 0, 0.62, 0.8);

  constructor(wood: MeshStandardMaterial) {
    super();
    const { width, depth, thickness } = TOP;
    const j = new Joiner();
    j.board([-width / 2, -thickness, -depth / 2], [width / 2, 0, depth / 2], 0, 0.5);
    this.top = new InstancedMesh(j.build(), wood, 1);
    this.top.setMatrixAt(0, new Matrix4());
    this.top.castShadow = this.top.receiveShadow = true;
    const { lamp } = this;
    lamp.position.set(LAMP.x, LAMP.y, LAMP.z);
    lamp.castShadow = true;
    lamp.shadow.mapSize.set(1024, 1024);
    lamp.shadow.camera.near = 30;
    lamp.shadow.camera.far = 220;
    lamp.shadow.bias = -0.0004;
    lamp.shadow.normalBias = 0.05;
    lamp.shadow.radius = 5;
    this.add(this.top, lamp, lamp.target);
  }

  dispose(): void {
    this.top.geometry.dispose();
    this.top.dispose();
    this.lamp.dispose();
  }
}
