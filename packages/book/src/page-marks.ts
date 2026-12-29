import {
  type BufferGeometry,
  CustomBlending,
  Mesh,
  ShaderMaterial,
  SrcColorFactor,
  Vector4,
  ZeroFactor,
} from 'three';

/** Fractions of the page, from its left and upper edges. */
export interface PageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a writer sees on a page besides its print. */
export interface PageMarks {
  page: number;
  caret?: PageRect | undefined;
  /** Selected text. More than `MOST` pieces are not shown. */
  selection: readonly PageRect[];
}

/** A page has fewer lines than this, but a line that runs in two directions takes several pieces. */
const MOST = 96;

/**
 * Caret and selection, laid over a page. They filter the light that comes from it, and so look the same in every
 * lighting as if they were on the paper. Drawn from numbers alone: moving them costs no picture.
 */
export class MarksMesh extends Mesh<BufferGeometry, ShaderMaterial> {
  private readonly rects: Vector4[];

  /** `page` is the geometry of the page below, with v running downward. It stays its owner's to dispose of. */
  constructor(page: BufferGeometry) {
    const rects = Array.from({ length: MOST }, () => new Vector4());
    super(
      page,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        blending: CustomBlending,
        blendSrc: ZeroFactor,
        blendDst: SrcColorFactor,
        uniforms: {
          rects: { value: rects },
          count: { value: 0 },
          caret: { value: new Vector4() },
        },
        vertexShader: /* glsl */ `
          varying vec2 at;
          void main() {
            at = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
          }`,
        fragmentShader: /* glsl */ `
          uniform vec4 rects[ ${MOST} ];
          uniform int count;
          uniform vec4 caret;
          varying vec2 at;
          float within( vec4 rect, vec2 pixel ) {
            vec2 edge = smoothstep( - 0.5 * pixel, 0.5 * pixel, at - rect.xy )
              * smoothstep( - 0.5 * pixel, 0.5 * pixel, rect.xy + rect.zw - at );
            return edge.x * edge.y;
          }
          void main() {
            vec2 pixel = max( fwidth( at ), vec2( 1e-6 ) );
            float selected = 0.0;
            for ( int i = 0; i < count; i ++ ) selected = max( selected, within( rects[ i ], pixel ) );
            vec3 light = mix( vec3( 1.0 ), vec3( 0.55, 0.74, 0.95 ), selected );
            if ( caret.w > 0.0 ) {
              // Never thinner than a pixel and a half.
              float wide = max( caret.z, 1.5 * pixel.x );
              vec4 stroke = vec4( caret.x - 0.5 * ( wide - caret.z ), caret.y, wide, caret.w );
              light = mix( light, vec3( 0.03, 0.05, 0.14 ), within( stroke, pixel ) );
            }
            if ( light.r > 0.999 ) discard;
            gl_FragColor = vec4( light, 1.0 );
          }`,
      }),
    );
    this.rects = rects;
    this.visible = false;
    this.renderOrder = 1;
  }

  /** The pointer goes through to the page. */
  override raycast(): void {}

  show(marks: PageMarks | undefined): void {
    const selection = marks?.selection.slice(0, MOST) ?? [];
    const { count, caret } = this.material.uniforms;
    selection.forEach((rect, i) => this.rects[i]!.set(rect.x, rect.y, rect.width, rect.height));
    count!.value = selection.length;
    const { x, y, width, height } = marks?.caret ?? { x: 0, y: 0, width: 0, height: 0 };
    (caret!.value as Vector4).set(x, y, width, height);
    this.visible = selection.length > 0 || height > 0;
  }

  dispose(): void {
    this.material.dispose();
    this.removeFromParent();
  }
}
