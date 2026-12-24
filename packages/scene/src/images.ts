import { Texture } from 'three';
import type { GLTFLoaderPlugin, GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * Decodes a picture without an `<img>` or a `blob:` URL, either of which a sandboxed frame may forbid.
 * The pixels are left as they are in the file.
 */
async function decode(blob: Blob, imageOrientation: ImageOrientation): Promise<Texture> {
  const texture = new Texture(
    await createImageBitmap(blob, {
      imageOrientation,
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    }),
  );
  // Bitmaps cannot be flipped on their way to the GPU, so that is done here or not at all.
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/** Loads a texture that begins at the lower left, as `TextureLoader` does. */
export async function loadTexture(url: string): Promise<Texture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} could not be loaded (${response.status}).`);
  return decode(await response.blob(), 'flipY');
}

interface Parser {
  json: { images: { bufferView?: number; mimeType?: string }[] };
  loadImageSource(sourceIndex: number, loader: unknown): Promise<Texture>;
}

/**
 * Makes `GLTFLoader` decode embedded pictures by itself. It would otherwise load them from `blob:` URLs,
 * and where those are blocked it leaves the textures out without an error.
 */
export function embeddedImages(gltf: GLTFParser): GLTFLoaderPlugin {
  const parser = gltf as unknown as Parser;
  const loadOther = parser.loadImageSource.bind(parser);
  const loaded = new Map<number, Promise<Texture>>();
  parser.loadImageSource = async (index, loader) => {
    const { bufferView, mimeType } = parser.json.images[index]!;
    if (bufferView === undefined) return loadOther(index, loader);
    // Textures that share a picture differ in how it is sampled.
    const earlier = loaded.get(index);
    if (earlier) return (await earlier).clone();
    const texture = (gltf.getDependency('bufferView', bufferView) as Promise<ArrayBuffer>).then(
      (data) => decode(new Blob([data], mimeType ? { type: mimeType } : {}), 'from-image'),
    );
    loaded.set(index, texture);
    return texture;
  };
  return { name: 'embedded-images' };
}
