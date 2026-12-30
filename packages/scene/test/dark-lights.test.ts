import { ShaderChunk } from 'three';
import { expect, test } from 'vitest';
import { passOverDarkLights } from '../src/dark-lights.ts';

const count = (text: string) => ShaderChunk.lights_fragment_begin.split(text).length - 1;

test('every kind of light that can be dark is passed over, however often it is asked for', () => {
  const before = count('RE_Direct( directLight,');
  expect(before).toBeGreaterThan(0);
  passOverDarkLights();
  passOverDarkLights();
  expect(count('RE_Direct( directLight,')).toBe(before);
  expect(count('if ( directLight.visible ) RE_Direct( directLight,')).toBe(before);
});
