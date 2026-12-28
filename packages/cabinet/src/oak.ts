import { Walnut } from '@turner/shelf/parts';
import { Color, InstancedBufferAttribute, type InstancedMesh } from 'three';
import { TRAY } from './layout.ts';

/**
 * Oiled oak, from the photographs of walnut. `faces`: each instance is cut from boards of its own, wherever it is
 * moved to. `tray`: dark toward the bottom.
 */
export class Oak extends Walnut {
  constructor(kind: 'plain' | 'faces' | 'tray' = 'plain') {
    super();
    this.color = new Color(0.74, 0.5, 0.3);
    this.roughness = 0.5;
    const compile = this.onBeforeCompile;
    this.onBeforeCompile = (shader, renderer) => {
      compile.call(this, shader, renderer);
      if (kind === 'faces')
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec2 board;')
          .replaceAll('instanceMatrix[3].xz', 'board');
      if (kind === 'tray')
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          float open = abs(vPlace.x) < ${(TRAY.width / 2 + 0.1).toFixed(2)}
            ? mix(0.1, 1.0, smoothstep(3.0, ${(TRAY.height + TRAY.floor).toFixed(1)}, vPlace.y))
            : 1.0;
          reflectedLight.indirectDiffuse *= open;
          reflectedLight.indirectSpecular *= open * open;`,
        );
    };
    this.customProgramCacheKey = () => `turner-cabinet-oak-${kind}`;
  }
}

/** Gives each instance its own boards, by numbers that stay with it. */
export function cutBoards(mesh: InstancedMesh, seeds: readonly number[]): void {
  const boards = Float32Array.from(seeds.flatMap((seed) => [seed * 97.3 + 41, seed * 61.7 + 113]));
  mesh.geometry.setAttribute('board', new InstancedBufferAttribute(boards, 2));
}
