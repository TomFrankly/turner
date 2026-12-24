import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Mesh, type MeshStandardMaterial } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, expect, it, vi } from 'vitest';
import { embeddedImages } from '../src/images.ts';

afterEach(() => vi.unstubAllGlobals());

it('finds the pictures inside a model where blob: URLs are blocked', async () => {
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({ width: blob.size, height: 1 }));
  const blocked = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    throw new Error('blocked');
  });
  const file = await readFile(join(import.meta.dirname, '../assets/props.glb'));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(embeddedImages);
  const { scene } = await loader.parseAsync(new Uint8Array(file).buffer, '');

  const plain = new Set<string>();
  const materials = new Set<string>();
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const material = object.material as MeshStandardMaterial;
    materials.add(material.name);
    if (!material.map) plain.add(material.name);
    else expect(material.map.flipY).toBe(false);
  });
  expect(blocked).not.toHaveBeenCalled();
  expect(materials.size).toBe(8);
  // The glass of the watch has no colour map in the file, only a roughness map.
  expect([...plain]).toEqual(['pocket_watch_glass']);
});
