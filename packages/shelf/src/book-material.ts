import {
  type DataArrayTexture,
  type DataTexture,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  type Texture,
} from 'three';
import { BANDS } from '@turner/cover';
import { LEAF_ALPHA } from './wardrobe.ts';

/**
 * Per-book data, eight texels of RGBA32F to a book:
 *
 *   0  position, binding (0 cloth, 1 jacket, 2 leather, 3 booklet, 4 quarter)
 *   1  quaternion
 *   2  thickness, height, width, shelter (1 on the shelf, 0 out in the light)
 *   3  colour of the case, linear, and wear
 *   4  spine: cell in the small sheet
 *   5  spine: cell in the large sheet
 *   6  cover: cell in the large sheet, or in the small one if negative width
 *   7  presence of: small spine, large spine, cover; clearance under the shelf above
 */
export const TEXELS = 8;
export const BOOKS_PER_ROW = 64;
/** Share of a quarter-bound front that is cloth, as `@turner/cover` paints it. */
const QUARTER = 0.15;

export interface BookUniforms {
  books: { value: DataTexture };
  spines: { value: Texture };
  nearSpines: { value: Texture };
  covers: { value: Texture };
  nearCovers: { value: Texture };
  detail: { value: DataArrayTexture };
}

const FETCH = /* glsl */ `
  uniform highp sampler2D books;
  attribute float book;
  vec4 bookTexel(int k) {
    int i = int(book + 0.5);
    return texelFetch(books, ivec2((i % ${BOOKS_PER_ROW}) * ${TEXELS} + k, i / ${BOOKS_PER_ROW}), 0);
  }
  vec3 turned(vec3 v, vec4 q) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
  // How far the back of a book stands out, cm.
  float bulgeOf(float thickness, float binding) {
    if (binding == 3.0) return thickness * 0.35;
    return clamp(thickness * (binding == 1.0 ? 0.12 : 0.17), 0.08, 0.7);
  }
`;

export function bookMaterial(uniforms: BookUniforms): MeshStandardMaterial {
  const material = new MeshStandardMaterial();
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${FETCH}
        attribute vec4 slice;
        attribute vec3 surface;
        varying vec3 vPoint;
        varying vec3 vSurface;
        varying vec3 vAcross;
        varying vec3 vUp;
        flat varying vec4 vSize;
        flat varying vec4 vCloth;
        flat varying vec4 vSmall;
        flat varying vec4 vLarge;
        flat varying vec4 vCover;
        flat varying vec4 vHas;
        flat varying float vBinding;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec4 place = bookTexel(0);
        vec4 turn = bookTexel(1);
        vSize = bookTexel(2);
        float bulge = bulgeOf(vSize.x, place.w);
        vec3 objectNormal = normal;
        if (surface.x == 0.0) {
          // The rounded back is a parabola, z = -bulge * u^2 over the half-thickness.
          float flatness = sqrt(1.0 - normal.y * normal.y);
          vec2 across = normalize(vec2(4.0 * bulge * slice.x / vSize.x, 1.0));
          objectNormal = vec3(across.x * flatness, normal.y, across.y * flatness);
        }
        vPoint = slice.xyz * vec3(vSize.x * 0.5, vSize.y, vSize.z * 0.5);
        // A booklet has no boards: its cover is a sheet of card, cut flush with the leaves.
        vPoint += place.w == 3.0 ? position * vec3(0.1, 0.03, 0.06) : position;
        vPoint.z += slice.w * bulge;
        vSurface = surface;
        // Direction in which u grows over the artwork.
        vec3 across = surface.x == 1.0 || surface.x == 2.0
          ? vec3(0.0, 0.0, -sign(objectNormal.x + 0.0001))
          : vec3(objectNormal.z, 0.0, -objectNormal.x);
        if (abs(normal.y) > 0.99) across = vec3(1.0, 0.0, 0.0);
        vAcross = normalMatrix * turned(across, turn);
        vUp = normalMatrix * turned(vec3(0.0, 1.0, 0.0), turn);
        objectNormal = turned(objectNormal, turn);
        vBinding = place.w;
        vCloth = bookTexel(3);
        vSmall = bookTexel(4);
        vLarge = bookTexel(5);
        vCover = bookTexel(6);
        vHas = bookTexel(7);`,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = turned(vPoint, turn) + place.xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform sampler2D spines;
        uniform sampler2D nearSpines;
        uniform sampler2D covers;
        uniform sampler2D nearCovers;
        uniform mediump sampler2DArray detail;
        varying vec3 vPoint;
        varying vec3 vSurface;
        varying vec3 vAcross;
        varying vec3 vUp;
        flat varying vec4 vSize;
        flat varying vec4 vCloth;
        flat varying vec4 vSmall;
        flat varying vec4 vLarge;
        flat varying vec4 vCover;
        flat varying vec4 vHas;
        flat varying float vBinding;

        vec4 art(sampler2D sheet, vec4 cell, vec2 uv, vec2 dx, vec2 dy) {
          vec2 size = abs(cell.zw);
          return textureGrad(sheet, cell.xy + clamp(uv, 0.0, 1.0) * size, dx * size, dy * size);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        // On faces seen edge-on, multisampling extrapolates far beyond the surface.
        vec3 point = clamp(vPoint, vec3(-0.6, 0.0, -0.6) * vSize.xyz, vec3(0.6, 1.0, 0.6) * vSize.xyz);
        vec2 artUv = vec2(vSurface.y, 1.0 - vSurface.z);
        vec2 artDx = dFdx(artUv);
        vec2 artDy = dFdy(artUv);
        float kind = floor(vSurface.x + 0.5);
        bool isLeaves = kind == 3.0;
        vec3 fabric = vCloth.rgb;
        float gold = 0.0;
        // What this part of the book is covered in: 0 cloth, 1 paper, 2 leather.
        float stuff = vBinding == 3.0 ? 1.0 : vBinding;
        if (vBinding == 4.0) stuff = kind == 1.0 && vSurface.y > ${QUARTER.toFixed(2)} ? 1.0 : 0.0;
        if (kind == 0.0 && vHas.x > 0.0) {
          vec4 print = art(spines, vSmall, artUv, artDx, artDy);
          if (vHas.y > 0.0) print = mix(print, art(nearSpines, vLarge, artUv, artDx, artDy), vHas.y);
          fabric = mix(fabric, print.rgb, vHas.x);
          gold = vHas.x * (1.0 - clamp((print.a - ${LEAF_ALPHA.toFixed(1)}) / ${(1 - LEAF_ALPHA).toFixed(1)}, 0.0, 1.0));
        } else if (kind == 1.0 && vHas.z > 0.0) {
          vec4 print = vCover.z > 0.0
            ? art(nearCovers, vCover, artUv, artDx, artDy)
            : art(covers, vCover, artUv, artDx, artDy);
          fabric = mix(fabric, print.rgb, vHas.z);
          gold = vHas.z * (1.0 - clamp((print.a - ${LEAF_ALPHA.toFixed(1)}) / ${(1 - LEAF_ALPHA).toFixed(1)}, 0.0, 1.0));
        }

        // Position on the surface in cm, for the weave.
        vec2 onSurface = kind == 0.0 ? vec2(vSurface.y * vSize.x, point.y) : vec2(point.z, point.y);
        float layer = stuff;
        // Repeats per cm: 32 threads or 11 pebbles to a repeat.
        float repeat = stuff == 0.0 ? 0.62 : stuff == 1.0 ? 0.25 : 0.8;
        if (isLeaves) {
          layer = 3.0;
          onSurface = vec2(point.x, (point.y + point.z) * 0.04);
          repeat = 0.55;
        }
        vec3 close = texture(detail, vec3(onSurface * repeat + vCloth.w * 7.0, layer)).rgb;
        vec3 wide = texture(detail, vec3(onSurface * vec2(0.021, 0.013) + vCloth.w * 3.0, 1.0)).rgb;

        float worn = 0.0;
        if (isLeaves) {
          // Old paper, darker toward the outside of the block where dust and hands have been.
          fabric = mix(vec3(0.62, 0.52, 0.37), vec3(0.74, 0.67, 0.53), fract(vCloth.w * 5.3)) * (0.55 + 0.6 * close.b);
        } else if (kind == 4.0 && vBinding == 3.0) {
          fabric = vec3(0.72, 0.66, 0.53);
        } else if (kind == 4.0) {
          float stripe = step(0.5, fract(point.x * 2.6));
          fabric = mix(vec3(0.7, 0.62, 0.45), vCloth.rgb * 1.3 + 0.03, stripe);
        } else {
          // Cloth and leather rub pale along their edges and fade unevenly over the years.
          float rim = min(min(point.y, vSize.y - point.y), 3.0);
          worn = (stuff == 1.0 ? 0.35 : 1.0) * (0.35 + 0.65 * vCloth.w);
          fabric *= 1.0 + (wide.b - 0.55) * 0.9 * worn * (1.0 - gold);
          fabric = mix(fabric, fabric * 1.35 + 0.035, worn * 0.6 * exp(-rim * 4.5) * (1.0 - gold));
          if (stuff == 0.0) fabric *= 0.86 + 0.24 * close.b;
          if (vBinding == 2.0) fabric *= 0.7 + 0.45 * close.b;
          if (kind == 0.0) {
            // Rounded backs gather grime in the joints.
            float joint = min(abs(vSurface.y * 2.0 - 1.0), 1.0);
            fabric *= 1.0 - 0.28 * joint * joint * joint;
          }
        }
        float band = 0.0;
        if (vBinding == 2.0 && kind == 0.0) {
          float at = point.y / vSize.y;
          float positions[5] = float[5](${BANDS.map((b) => (1 - b).toFixed(3)).join(', ')});
          for (int i = 0; i < 5; i++) {
            float d = (at - positions[i]) * vSize.y / 0.17;
            band += -d * exp(-d * d) * 1.5;
          }
        }
        // Two wire staples hold a booklet together.
        float wire = 0.0;
        if (vBinding == 3.0 && kind == 0.0) {
          float along = min(abs(point.y - vSize.y * 0.24), abs(point.y - vSize.y * 0.76));
          wire = (1.0 - smoothstep(0.03, 0.05, abs(point.x))) * (1.0 - smoothstep(0.55, 0.6, along));
          fabric = mix(fabric, vec3(0.55, 0.54, 0.52), wire);
        }
        diffuseColor.rgb *= mix(fabric, vec3(0.93, 0.62, 0.26), gold);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float roughnessFactor = stuff == 0.0 ? 0.86 : stuff == 1.0 ? 0.5 : 0.46;
        if (isLeaves || kind == 4.0) roughnessFactor = 0.95;
        roughnessFactor += (0.55 - wide.b) * 0.3 * worn;
        roughnessFactor = mix(roughnessFactor, 0.34, max(gold, wire));`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        'float metalnessFactor = max(gold * 0.92, wire * 0.9);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec2 bump = (close.rg - 0.5) * (stuff == 0.0 ? 0.7 : stuff == 1.0 ? 0.25 : 1.3);
        if (isLeaves) bump = vec2(close.r - 0.5, 0.0) * 1.2;
        if (kind == 4.0) bump = vec2(0.0);
        bump *= 1.0 - 0.5 * gold;
        normal = normalize(normal + bump.x * normalize(vAcross) + (bump.y - band) * normalize(vUp));`,
      )
      .replace(
        '#include <aomap_fragment>',
        /* glsl */ `
        // On the shelf, light arrives only from the front: less of it deep between two books, and less
        // near the shelf above. Contact shadows come from the scene's own ambient occlusion.
        float depth = max(0.0, vSize.z * 0.5 - bulgeOf(vSize.x, vBinding) * 0.6 - point.z);
        float above = vHas.w + vSize.y - point.y;
        float open = exp(-depth * (kind == 0.0 ? 0.25 : 0.16));
        open *= mix(0.42, 1.0, smoothstep(0.0, 9.0, above));
        open *= mix(0.72, 1.0, smoothstep(0.0, 3.5, point.y));
        open = mix(1.0, open, vSize.w);
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= open * open;`,
      )
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        float bulgeOf(float thickness, float binding) {
          if (binding == 3.0) return thickness * 0.35;
          return clamp(thickness * (binding == 1.0 ? 0.12 : 0.17), 0.08, 0.7);
        }`,
      );
  };
  material.customProgramCacheKey = () => 'turner-shelf-book';
  return material;
}

/** Depth of the plain boxes that stand in for books when shadows are drawn. */
export function bookShadowMaterial(books: { value: DataTexture }): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.books = books;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FETCH}`)
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec4 size = bookTexel(2);
        // Drawn a little small, so that a book does not shade its own surface.
        vec3 point = position * max(size.xyz - vec3(0.12, 0.1, 0.5), 0.0) + vec3(0.0, size.y * 0.5, -0.1);
        vec3 transformed = turned(point, bookTexel(1)) + bookTexel(0).xyz;`,
      );
  };
  material.customProgramCacheKey = () => 'turner-shelf-book-shadow';
  return material;
}
