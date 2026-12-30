import { ShaderChunk } from 'three';

const LIT = 'RE_Direct( directLight,';

/**
 * Has the programs made from now on pass over a light where it gives nothing. Lights that are off stay in the count that
 * programs depend on, and each would otherwise cost as much as one that is on. The picture is the same to the bit.
 */
export function passOverDarkLights(): void {
  const chunk = ShaderChunk.lights_fragment_begin;
  if (chunk.includes(`visible ) ${LIT}`)) return;
  ShaderChunk.lights_fragment_begin = chunk.replaceAll(LIT, `if ( directLight.visible ) ${LIT}`);
}
