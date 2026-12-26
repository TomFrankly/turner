/** `least` is for devices that have run out of memory with `low`. */
export type Quality = 'least' | 'low' | 'medium' | 'high';

export interface QualitySettings {
  /** Upper bound on device pixels per CSS pixel. */
  maxPixelRatio: number;
  /** MSAA samples. */
  samples: number;
  occlusion: 'off' | 'half' | 'full';
  shadowMapHeight: number;
  patternSize: number;
  motes: number;
  hazeSteps: number;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  least: {
    maxPixelRatio: 1.5,
    samples: 0,
    occlusion: 'off',
    shadowMapHeight: 1024,
    patternSize: 256,
    motes: 300,
    hazeSteps: 6,
  },
  low: {
    maxPixelRatio: 1.5,
    samples: 2,
    occlusion: 'off',
    shadowMapHeight: 2048,
    patternSize: 512,
    motes: 1200,
    hazeSteps: 10,
  },
  medium: {
    maxPixelRatio: 2,
    samples: 4,
    occlusion: 'half',
    shadowMapHeight: 4096,
    patternSize: 768,
    motes: 2600,
    hazeSteps: 16,
  },
  high: {
    maxPixelRatio: 2,
    samples: 4,
    occlusion: 'full',
    shadowMapHeight: 4096,
    patternSize: 1024,
    motes: 4200,
    hazeSteps: 24,
  },
};
