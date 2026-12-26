import { composeJacket, loadJacketSpec } from '@turner/cover';
import type { LibraryExperienceOptions } from '@turner/experience';
import jackets from 'virtual:jackets';

/** The jackets that come with the block, for books whose page has no cover of its own. */
export const ownJackets: NonNullable<LibraryExperienceOptions['artwork']> = {
  async artwork({ coverUrl, text }, { width, height, thickness }) {
    const path = !coverUrl && text?.kind === 'gutenberg' ? jackets[text.id] : undefined;
    if (!path) return undefined;
    const spec = await loadJacketSpec(new URL(path, document.baseURI).href);
    return composeJacket({ ...spec, size: { width, height, spine: thickness } });
  },
};
