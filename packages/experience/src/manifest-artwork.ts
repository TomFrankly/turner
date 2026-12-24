import { composeJacket, loadJacketSpec } from '@turner/cover';
import { type BookManifest, loadManifest } from '@turner/reading';
import type { ArtworkSource } from '@turner/shelf';

/** Covers from the manifests that books refer to, where these have one. */
export function manifestArtwork(): ArtworkSource {
  const manifests = new Map<string, Promise<BookManifest | undefined>>();
  return {
    async artwork({ text }, { width, height, thickness }) {
      if (text?.kind !== 'manifest') return undefined;
      let request = manifests.get(text.url);
      if (!request) manifests.set(text.url, (request = loadManifest(text.url)));
      const cover = (await request)?.cover;
      if (!cover) return undefined;
      const spec = await loadJacketSpec(cover);
      return composeJacket({ ...spec, size: { width, height, spine: thickness } });
    },
  };
}
