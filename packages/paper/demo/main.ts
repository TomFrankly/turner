import * as THREE from 'three';
import {
  PaperSheet,
  SheetGroup,
  SheetSurface,
  type Side,
  type SupportSurface,
} from '../src/index.ts';

/** Two page stacks on a desk, five loose leaves between them, and a mouse to turn them with. */

const WIDTH = 14;
const HEIGHT = 21;
const LEAVES = 5;
const STACK = { left: 0.9, right: 1.5 };
const SPINE_Y = 0.8;

/** Pages dive into the gutter over the last centimetre or so. */
const support: SupportSurface = {
  heightAt(x, z) {
    const reach = Math.abs(x);
    if (reach > WIDTH || Math.abs(z) > HEIGHT / 2) return 0;
    const top = x < 0 ? STACK.left : STACK.right;
    return top - (top - SPINE_Y) * Math.exp(-((reach / 0.9) ** 2));
  },
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#2a2521');
scene.add(new THREE.HemisphereLight('#dfe8ff', '#6b4a2e', 1.1));
const sun = new THREE.DirectionalLight('#ffe9c8', 3.2);
sun.position.set(-26, 30, -14);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.04;
Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 5, far: 90 });
scene.add(sun);

const camera = new THREE.PerspectiveCamera(34, 1, 1, 300);
const views: Record<string, [THREE.Vector3, THREE.Vector3]> = {
  desk: [new THREE.Vector3(0, 36, 40), new THREE.Vector3(0, 2, 1)],
  low: [new THREE.Vector3(4, 13, 46), new THREE.Vector3(0, 5, 0)],
  close: [new THREE.Vector3(12, 16, 26), new THREE.Vector3(1, 4, 2)],
};
const parameters = new URLSearchParams(location.search);
const [eye, aim] = views[parameters.get('view') ?? 'desk'] ?? views.desk!;
camera.position.copy(eye);
camera.lookAt(aim);

const desk = new THREE.Mesh(
  new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: '#5a3a22', roughness: 0.7 }),
);
desk.receiveShadow = true;
scene.add(desk);

const stackGeometry = new THREE.PlaneGeometry(2 * WIDTH, HEIGHT, 160, 1).rotateX(-Math.PI / 2);
const stackPositions = stackGeometry.getAttribute('position');
for (let i = 0; i < stackPositions.count; i++) {
  const x = stackPositions.getX(i);
  stackPositions.setY(i, support.heightAt(x * 0.9999, 0) - 0.03);
}
stackGeometry.computeVertexNormals();
const stack = new THREE.Mesh(
  stackGeometry,
  new THREE.MeshStandardMaterial({ color: '#efe6d2', roughness: 0.95, side: THREE.DoubleSide }),
);
stack.receiveShadow = true;
scene.add(stack);

/** Text-like bars, so that any stretching or shearing of the paper would show. */
function pageTexture(folio: number): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 700;
  canvas.height = 1050;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f3ebd9';
  ctx.fillRect(0, 0, 700, 1050);
  ctx.fillStyle = '#4a4138';
  ctx.font = '22px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(String(folio), 350, 1000);
  let seed = folio * 7919 + 1;
  for (let line = 0; line < 34; line++) {
    let x = line % 9 === 0 ? 120 : 85;
    while (x < 600) {
      seed = (seed * 16807) % 2147483647;
      const word = Math.min(14 + (seed % 60), 615 - x);
      ctx.fillRect(x, 95 + line * 25, word, 7);
      x += word + 9;
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

class Leaf {
  readonly sheet: PaperSheet;
  readonly surface: SheetSurface;
  readonly mesh = new THREE.Group();
  readonly recto: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();

  constructor(index: number) {
    this.sheet = new PaperSheet({
      width: WIDTH,
      height: HEIGHT,
      support,
      spine: { x: 0, y: SPINE_Y },
      contactOffset: 0.02 + 0.03 * (LEAVES - 1 - index),
    });
    this.surface = new SheetSurface(this.sheet.columns, this.sheet.rows, 3);
    const { geometry, surface } = this;
    geometry.setAttribute('position', new THREE.BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(surface.normals, 3));
    // Textures have their origin at the bottom.
    const uvs = surface.uvs.map((value, i) => (i % 2 ? 1 - value : value));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));

    const versoTexture = pageTexture(2 * index + 2);
    versoTexture.wrapS = THREE.RepeatWrapping;
    versoTexture.repeat.x = -1;
    const material = (map: THREE.Texture, side: THREE.Side) =>
      new THREE.MeshStandardMaterial({ map, side, roughness: 0.92 });
    this.recto = new THREE.Mesh(geometry, material(pageTexture(2 * index + 1), THREE.FrontSide));
    const verso = new THREE.Mesh(geometry, material(versoTexture, THREE.BackSide));
    this.mesh.add(this.recto, verso);
    for (const mesh of [this.recto, verso]) {
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
    }
    this.refresh();
  }

  refresh(): void {
    this.surface.update(this.sheet.positions);
    this.geometry.getAttribute('position').needsUpdate = true;
    this.geometry.getAttribute('normal').needsUpdate = true;
  }
}

const leaves = Array.from({ length: LEAVES }, (_, i) => new Leaf(i));
const group = new SheetGroup(leaves.map((leaf) => leaf.sheet));
for (const leaf of leaves) scene.add(leaf.mesh);

function turn(side: Side): void {
  const candidates = leaves.map((leaf) => leaf.sheet).filter((sheet) => sheet.side !== side);
  (side === 'left' ? candidates[0] : candidates.at(-1))?.turnTo(side);
}
window.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowRight') turn('left');
  if (event.key === 'ArrowLeft') turn('right');
});

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
const hit = new THREE.Vector3();
let held: PaperSheet | undefined;

function aimAt(event: PointerEvent): void {
  pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);
  raycaster.setFromCamera(pointer, camera);
}
renderer.domElement.addEventListener('pointerdown', (event) => {
  aimAt(event);
  // Backfaces do not count, so test the leaves double-sided through the recto material.
  let best: THREE.Intersection | undefined;
  for (const leaf of leaves) {
    const material = leaf.recto.material as THREE.Material;
    material.side = THREE.DoubleSide;
    leaf.recto.geometry.computeBoundingSphere();
    const first = raycaster.intersectObject(leaf.recto)[0];
    material.side = THREE.FrontSide;
    if (first?.uv && (!best || first.distance < best.distance)) {
      best = first;
      held = leaf.sheet;
    }
  }
  if (!best?.uv || !held) return;
  renderer.domElement.setPointerCapture(event.pointerId);
  held.grab(best.uv.x, 1 - best.uv.y);
});
renderer.domElement.addEventListener('pointermove', (event) => {
  if (!held) return;
  aimAt(event);
  // The hand follows an arch over the book: twice intersected, so height and position agree.
  for (let pass = 0, height = 2; pass < 4; pass++) {
    dragPlane.constant = -height;
    if (!raycaster.ray.intersectPlane(dragPlane, hit)) return;
    height = held.comfortableHeight(hit.x, hit.z);
  }
  held.dragTo(hit.x, hit.y, hit.z);
});
window.addEventListener('pointerup', () => {
  held?.release();
  held = undefined;
});

function resize(): void {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

function advance(dt: number): void {
  group.step(dt);
  for (const leaf of leaves) if (!leaf.sheet.atRest) leaf.refresh();
}

if (parameters.has('manual')) {
  // For scripted captures: the page is advanced and drawn from outside.
  Object.assign(window, { group, advance, turn, draw: () => renderer.render(scene, camera) });
} else {
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    advance((now - last) / 1000);
    last = now;
    renderer.render(scene, camera);
  });
}
