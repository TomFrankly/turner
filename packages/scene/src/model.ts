import type { Group } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { embeddedImages } from './images.ts';

/**
 * Loads a `.glb`, or the same packed as `{ "base64": … }` in a `.json`, for hosts that serve no `.glb`: see
 * `packModels` in `scripts/vite-books.ts`.
 */
export async function loadModel(url: string): Promise<Group> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} could not be loaded (${response.status}).`);
  const packed = new URL(url, 'http://host').pathname.endsWith('.json');
  const data = packed
    ? unpack(((await response.json()) as { base64: string }).base64)
    : await response.arrayBuffer();
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(embeddedImages);
  return (await loader.parseAsync(data, '')).scene;
}

function unpack(base64: string): ArrayBuffer {
  const characters = atob(base64);
  const bytes = new Uint8Array(characters.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = characters.charCodeAt(i);
  return bytes.buffer;
}
