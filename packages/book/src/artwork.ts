import type { CoverArt } from '@turner/core';
import { type Preparation, uploadInStrips } from '@turner/scene/warm-up';
import type { Texture, WebGLRenderer } from 'three';
import type { NotebookArt } from './coil-binding.ts';
import { shareTexture } from './materials.ts';
import { pageTexture } from './page-textures.ts';

/** Jacket artwork with, optionally, printed flaps; otherwise they take up the colour at the fore-edge. */
export interface JacketArt extends CoverArt {
  frontFlap?: CoverArt['front'];
  backFlap?: CoverArt['back'];
}

const printed = new WeakMap<CoverArt['front'], Texture>();

const panelsOf = (art: JacketArt | NotebookArt) =>
  ('plastic' in art
    ? [art.front]
    : [art.front, art.spine, art.back, art.frontFlap, art.backFlap]
  ).filter((image) => image !== undefined);

/**
 * Sends artwork to the graphics card ahead of the books that will be bound in it. It stays there until
 * `discardJacket`, or as long as one of them needs it.
 */
export function* prepareJacket(renderer: WebGLRenderer, art: JacketArt | NotebookArt): Preparation {
  for (const image of panelsOf(art)) {
    const texture = pageTexture(image);
    printed.set(image, texture);
    yield* uploadInStrips(renderer, texture);
    yield;
  }
}

export function discardJacket(art: JacketArt | NotebookArt): void {
  for (const image of panelsOf(art)) {
    printed.get(image)?.dispose();
    printed.delete(image);
  }
}

export function textureOf(image: CoverArt['front']): Texture {
  const ready = printed.get(image);
  return ready ? shareTexture(ready) : pageTexture(image);
}
