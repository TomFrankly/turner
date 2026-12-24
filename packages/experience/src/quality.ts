import type { Quality } from '@turner/scene';

/** A starting point; scenes lower their resolution by themselves where this is still too much. */
export function chooseQuality(): Quality {
  return matchMedia('(pointer: coarse)').matches ? 'low' : 'medium';
}
