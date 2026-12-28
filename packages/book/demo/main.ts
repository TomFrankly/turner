import type { BookDimensions } from '@turner/core';
import { notebookDimensions } from '@turner/cover';
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { BookInteraction, BookObject, PaperSheet } from '../src/index.ts';
import { placeholderCover, placeholderNotebook, placeholderPages } from './placeholders.ts';

// Arrow keys turn pages, Home and End riffle, Escape closes. `?manual` leaves time to the caller,
// who steps it with `demo.advance(seconds)`. `?leaves` sets the thickness of the book, `?page` where
// it opens. `?notebook` shows a notebook on a coil instead; its value picks one of several covers.
const query = new URLSearchParams(location.search);
const notebook = query.get('notebook');
const leafCount = Number(query.get('leaves') ?? (notebook === null ? 188 : 40));
const bound: BookDimensions = {
  pageWidth: 14,
  pageHeight: 21,
  leafCount,
  leafThickness: 0.0148,
  boardThickness: 0.28,
  boardSquare: 0.3,
};
const dimensions = notebook === null ? bound : notebookDimensions(leafCount);

const canvas = document.querySelector('canvas')!;
const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;

const scene = new Scene();
scene.background = new Color('#2a221b');
scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment()).texture;
scene.environmentIntensity = 0.5;
const sun = new DirectionalLight('#ffe2b8', 3.2);
sun.position.set(-32, 38, -22);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, {
  left: -26,
  right: 26,
  top: 26,
  bottom: -26,
  near: 10,
  far: 100,
});
scene.add(sun);

const desk = new Mesh(
  new PlaneGeometry(120, 80),
  new MeshStandardMaterial({ color: '#6d4a30', roughness: 0.6 }),
);
desk.rotation.x = -Math.PI / 2;
desk.receiveShadow = true;
scene.add(desk);

const camera = new PerspectiveCamera(35, 1, 1, 400);
camera.position.set(0, 46, 27);

PaperSheet.warmUp();
const book = new BookObject({
  dimensions,
  rasterizer: placeholderPages(leafCount * 2, dimensions.pageHeight / dimensions.pageWidth),
  cover:
    notebook === null
      ? placeholderCover()
      : await placeholderNotebook(dimensions, Number(notebook) || 0),
  initialPage: Number(query.get('page') ?? 0),
  textures: { fineWidth: Number(query.get('fine') ?? 1536) },
});
scene.add(book);

const interaction = new BookInteraction(book, camera, canvas, {
  onActiveChange: (active) => (controls.enabled = !active),
});
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1, 0);
controls.update();

window.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowRight') book.next();
  if (event.key === 'ArrowLeft') book.previous();
  if (event.key === 'Home') book.goToPage(0);
  if (event.key === 'End') book.goToPage(leafCount * 2 - 1);
  if (event.key === 'Escape') book.close();
});

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  book.needsRender = true;
}
window.addEventListener('resize', resize);
resize();
controls.addEventListener('change', () => (book.needsRender = true));

function advance(seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 60) book.update(1 / 60);
}
function render() {
  renderer.render(scene, camera);
  book.needsRender = false;
}
Object.assign(window, {
  demo: { book, camera, controls, interaction, renderer, scene, advance, render },
});

if (!query.has('manual')) {
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    book.update((now - last) / 1000);
    last = now;
    controls.update();
    if (book.needsRender) render();
  });
}
