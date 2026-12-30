import { ShaderChunk } from 'three';
import { expect, test } from 'vitest';
import { steadyShadows } from '../src/steady-shadows.ts';

test('takes the noise out of the shadows of all lights but point lights', () => {
  const lights = () => ShaderChunk.shadowmap_pars_fragment.split('float getPointShadow')[0]!;
  expect(lights()).toContain('interleavedGradientNoise( gl_FragCoord');
  steadyShadows();
  steadyShadows();
  expect(lights()).not.toContain('interleavedGradientNoise( gl_FragCoord');
  expect(lights().split('/ 144.0').length).toBe(2);
});
