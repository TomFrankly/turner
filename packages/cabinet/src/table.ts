import { Joiner } from '@turner/shelf/parts';
import { InstancedMesh, Matrix4, type MeshStandardMaterial } from 'three';

/** cm */
const TABLE = { width: 190, depth: 100, thickness: 3.4 } as const;

/** A plain table top, its middle at the origin. */
export function tableTop(wood: MeshStandardMaterial): InstancedMesh {
  const { width, depth, thickness } = TABLE;
  const j = new Joiner();
  j.board([-width / 2, -thickness, -depth / 2], [width / 2, 0, depth / 2], 0, 0.5);
  const mesh = new InstancedMesh(j.build(), wood, 1);
  mesh.setMatrixAt(0, new Matrix4());
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
