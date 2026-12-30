import { NOISE } from '@turner/scene';
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
} from 'three';
import { FOLDER } from './layout.ts';

const { width, tab, tabWidth } = FOLDER;
const HALF = width / 2;
/** Slope at either side of a tab. */
export const SHOULDER = 1.1;

/**
 * Half of a folder, standing on its crease at the origin and facing +z. `lift` is 1 where a vertex goes along with
 * the tab, whose place is that of the instance, so that all folders are drawn at once.
 */
export function flap(height: number, tabbed: boolean): BufferGeometry {
  const position: number[] = [];
  const lift: number[] = [];
  const index: number[] = [];
  // Across: place without the tab, share of the tab's own place, height above the straight edge.
  const columns: [x: number, lift: number, rise: number][] = [
    [-HALF, 0, -1],
    [-HALF + 0.3, 0, -0.3],
    [-HALF + 1, 0, 0],
  ];
  if (tabbed) {
    const [foot, head] = [tabWidth / 2 + SHOULDER, tabWidth / 2];
    const side: [number, number][] = [
      [-foot, 0],
      [-foot + 0.3, 0.12],
      [-head - 0.25, tab - 0.45],
      [-head + 0.05, tab - 0.12],
      [-head + 0.4, tab],
    ];
    for (const [x, rise] of side) columns.push([x, 1, rise]);
    for (const [x, rise] of side.slice().reverse()) columns.push([-x, 1, rise]);
  } else columns.push([0, 0, 0]);
  columns.push([HALF - 1, 0, 0], [HALF - 0.3, 0, -0.3], [HALF, 0, -1]);
  // Up: evenly to the straight edge, and one more step to the top of the tab.
  const ROWS = 6;
  for (const [x, share, rise] of columns) {
    for (let row = 0; row <= ROWS; row++) {
      const t = row / ROWS;
      position.push(x, t * (height + rise), 0);
      lift.push(share);
    }
  }
  for (let c = 0; c + 1 < columns.length; c++) {
    for (let row = 0; row < ROWS; row++) {
      const a = c * (ROWS + 1) + row;
      const b = a + ROWS + 1;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3));
  geometry.setAttribute(
    'normal',
    new Float32BufferAttribute(
      lift.flatMap(() => [0, 0, 1]),
      3,
    ),
  );
  geometry.setAttribute('lift', new Float32BufferAttribute(lift, 1));
  geometry.setIndex(index);
  return geometry;
}

/** What is particular to a folder: place of its tab, how far it bows, and a number that tells it from others. */
export const TRAITS = 'traits';
/** 1 where it lies open, and light reaches all of it. */
export const LAID = 'laid';

const BEND = /* glsl */ `
  attribute float lift;
  attribute vec3 traits;
  // Card bows between its crease and its free edge.
  float bowAt(float y) {
    float t = clamp(y / ${FOLDER.back.toFixed(1)}, 0.0, 1.1);
    return traits.y * 4.0 * t * (1.0 - t);
  }
  float bowSlope(float y) {
    float t = clamp(y / ${FOLDER.back.toFixed(1)}, 0.0, 1.1);
    return traits.y * 4.0 * (1.0 - 2.0 * t) / ${FOLDER.back.toFixed(1)};
  }`;

/** Coloured manila card, darker toward the bottom of the drawer, where little light comes. */
export function manila(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.86, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\n${BEND}\nattribute float laid;\nvarying vec3 vCard;\nvarying float vOwn;\nvarying float vLaid;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        'vec3 objectNormal = normalize(vec3(0.0, -bowSlope(position.y), 1.0));',
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = position + vec3(lift * traits.x, 0.0, bowAt(position.y));
        vCard = transformed;
        vOwn = traits.z;
        vLaid = laid;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vCard;\nvarying float vOwn;\nvarying float vLaid;\n${NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 grain = vCard.xy + vOwn * 40.0;
        // Fibres in the pulp, and years of handling along the upper edge.
        float fibre = noise(grain * vec2(7.0, 2.2)) * 0.5 + noise(grain * vec2(2.6, 9.0) + 9.0) * 0.5;
        float cloud = noise(grain * 0.23);
        diffuseColor.rgb *= 0.93 + 0.1 * fibre + 0.09 * (cloud - 0.5);
        float edge = smoothstep(2.2, 0.0, ${FOLDER.back.toFixed(1)} - vCard.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.93, 0.89, 0.82), edge * 0.5 * cloud);
        // Scored lines at the foot, for folders that grow fat.
        float score = 1.0 - smoothstep(0.03, 0.09, abs(fract(vCard.y / 0.9) - 0.5) * 0.9) * 1.0;
        diffuseColor.rgb *= 1.0 - 0.1 * score * step(vCard.y, 3.2);`,
      )
      .replace(
        '#include <aomap_fragment>',
        `float open = mix(0.16, 1.0, smoothstep(6.0, ${FOLDER.back.toFixed(1)}, vCard.y));
        open = mix(open, 1.0, vLaid);
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= open * open;`,
      );
  };
  material.customProgramCacheKey = () => 'turner-cabinet-card';
  return material;
}

export function manilaShadow(): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${BEND}`)
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = position + vec3(lift * traits.x, 0.0, bowAt(position.y));',
      );
  };
  material.customProgramCacheKey = () => 'turner-cabinet-card-shadow';
  return material;
}
