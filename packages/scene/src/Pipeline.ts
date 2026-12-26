import {
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { type Camera, Color, HalfFloatType, type Scene, Uniform, type WebGLRenderer } from 'three';
import type { QualitySettings } from './quality.ts';

/** Vignette and a trace of film grain, applied to display-referred colour. */
class FinishEffect extends Effect {
  constructor() {
    super(
      'FinishEffect',
      /* glsl */ `
        uniform float vignette;
        uniform float grain;

        float hash(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * 0.1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }

        void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
          vec2 d = (uv - 0.5) * vec2(1.0, 0.92);
          float shade = 1.0 - vignette * smoothstep(0.16, 0.62, dot(d, d) * 1.6);
          vec3 color = inputColor.rgb * shade;
          // Triangular noise, about one step of an 8-bit display at any brightness: enough to dither dark
          // gradients. It stands still, because frames are drawn only when something moves, and a pattern
          // that changed with them would set the whole picture shimmering whenever anything did.
          float n = hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + 17.3) - 1.0;
          float level = sqrt(max(dot(color, vec3(0.2126, 0.7152, 0.0722)), 0.0));
          color += n * (0.0003 + grain * level * (1.0 - 0.5 * level));
          outputColor = vec4(max(color, 0.0), inputColor.a);
        }`,
      {
        uniforms: new Map<string, Uniform>([
          ['vignette', new Uniform(0.4)],
          ['grain', new Uniform(0.01)],
        ]),
      },
    );
  }

  set vignette(value: number) {
    this.uniforms.get('vignette')!.value = value;
  }
}

/** Beauty pass, ambient occlusion, bloom, tone mapping and finishing. */
export class Pipeline {
  private readonly composer: EffectComposer;
  private readonly finish = new FinishEffect();
  private readonly bloom: BloomEffect;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: Camera, quality: QualitySettings) {
    this.composer = new EffectComposer(renderer, {
      frameBufferType: HalfFloatType,
      multisampling: Math.min(quality.samples, renderer.capabilities.maxSamples),
    });
    this.composer.addPass(new RenderPass(scene, camera));

    if (quality.occlusion !== 'off') {
      const occlusion = new N8AOPostPass(scene, camera);
      occlusion.setQualityMode(quality.occlusion === 'full' ? 'Medium' : 'Low');
      const { configuration } = occlusion;
      configuration.halfRes = quality.occlusion === 'half';
      configuration.aoRadius = 5;
      configuration.distanceFalloff = 1;
      configuration.intensity = 2.4;
      // Light that reaches a crevice in wood has bounced off wood.
      configuration.color = new Color(0.05, 0.022, 0.01);
      configuration.gammaCorrection = false;
      configuration.transparencyAware = false;
      this.composer.addPass(occlusion);
    }

    this.bloom = new BloomEffect({
      mipmapBlur: true,
      // Above the brightest page, so that ink is never veiled.
      luminanceThreshold: 1.35,
      luminanceSmoothing: 0.3,
      intensity: 0.55,
      radius: 0.78,
    });
    // Khronos PBR Neutral leaves colours below about 0.8 as they are, so paper and cover art keep
    // the values they were painted with; filmic curves turn the paper grey or orange.
    const toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    this.composer.addPass(new EffectPass(camera, this.bloom, toneMapping, this.finish));
  }

  set vignette(value: number) {
    this.finish.vignette = value;
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  /** Gives back the memory of the largest buffers, until the next `render`. */
  relax(): void {
    this.composer.inputBuffer.dispose();
    this.composer.outputBuffer.dispose();
  }

  dispose(): void {
    this.composer.dispose();
  }
}
