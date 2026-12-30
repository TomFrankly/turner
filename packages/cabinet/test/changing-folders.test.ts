import type { ShelfBook } from '@turner/core';
import { Matrix4, Quaternion, Texture, TextureLoader, Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CabinetScene } from '../src/cabinet-scene.ts';
import type { FolderView } from '../src/types.ts';

const STEP = 1 / 60;
/** Nothing goes faster than this, cm in a step: 5 m/s, as a notebook does at most that is pushed about in a pile. */
const FASTEST = 500 * STEP;

/** Draws nothing. */
class Canvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return new Proxy({} as Record<string, unknown>, {
      get: (its, name: string) => {
        if (name in its) return its[name];
        if (name === 'measureText')
          return (text: string) => ({
            width: 7 * text.length,
            actualBoundingBoxAscent: 8,
            actualBoundingBoxDescent: 2,
          });
        return () => ({ addColorStop: () => {} });
      },
    });
  }
}

beforeAll(() => {
  vi.stubGlobal('OffscreenCanvas', Canvas);
  // Files are never there.
  const nothing = { load: () => new Promise(() => {}), fonts: { add: () => {} } };
  vi.stubGlobal(
    'FontFace',
    class {
      load = nothing.load;
    },
  );
  vi.stubGlobal('self', nothing);
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture());
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const folder = (id: string) => ({
  id,
  label: id,
  color: '#e2c48d',
  bookIds: Array.from({ length: 9 }, (_, i) => `${id}-${i}`),
});
const drawer = (id: string) => ({
  id,
  title: id,
  count: 27,
  folders: ['a', 'b', 'c'].map((name) => folder(`${id}${name}`)),
});

function cabinet(folderView: FolderView): CabinetScene {
  const drawers = [drawer('one'), drawer('two')];
  const books = drawers
    .flatMap(({ folders }) => folders.flatMap(({ bookIds }) => bookIds))
    .map((id): ShelfBook => ({ id, title: id, author: '', wordCount: 0 }));
  return new CabinetScene({ books, filing: { drawers }, folderView });
}

/** What is drawn outside of drawers. Nobody sees where one is in a folder that is shut in its drawer. */
function look(scene: CabinetScene): Map<string, Vector3> {
  const seen = new Map<string, Vector3>();
  for (const { sheets, laid, folderId } of scene['spreads']) {
    if (laid) seen.set(`folder ${folderId}`, laid.frame.position.clone());
    for (const each of sheets)
      if (each.visible && scene['isOut'](each) && (each.hand || laid?.share !== 0))
        seen.set(each.note.book.id, each.pose.position.clone());
  }
  return seen;
}

/** Radians in a step that the front of a folder in its drawer swings at most. */
const QUICKEST = 0.12;
const fronts = new WeakMap<object, Map<string, number>>();
const matrix = new Matrix4();

/** Sees to it that every folder is drawn once: by its drawer, or in the air. */
function handedOver(scene: CabinetScene): void {
  for (const { contents, plan } of scene['pulls']) {
    const before = fronts.get(contents) ?? new Map<string, number>();
    const now = new Map<string, number>();
    plan.folders.forEach(({ id }, i) => {
      contents['backs'].getMatrixAt(i, matrix);
      const inDrawer = matrix.getMaxScaleOnAxis() > 0 ? 1 : 0;
      const inAir = scene['spreads'].filter(
        ({ folderId, laid }) => laid?.parent && folderId === id,
      ).length;
      expect(inDrawer + inAir, `pictures of the folder ${id}`).toBe(1);
      if (!inDrawer) return;
      const { lean } = contents.flapsOf(i)[1];
      now.set(`${plan.id} ${id}`, lean);
      const last = before.get(`${plan.id} ${id}`);
      if (last !== undefined)
        expect(Math.abs(lean - last), `swing of ${id}`).toBeLessThan(QUICKEST);
    });
    fronts.set(contents, now);
  }
}

const pictures = new WeakMap<CabinetScene, Map<string, Vector3>>();

/** Goes on for some seconds, and sees to it that nothing jumps. */
function run(scene: CabinetScene, seconds: number): void {
  let before = pictures.get(scene) ?? new Map<string, Vector3>();
  for (let t = 0; t < seconds; t += STEP) {
    scene['advance'](STEP);
    handedOver(scene);
    const now = look(scene);
    for (const [what, at] of now) {
      const last = before.get(what);
      if (last) expect(last.distanceTo(at), `${what} after ${t.toFixed(2)}`).toBeLessThan(FASTEST);
    }
    before = now;
  }
  pictures.set(scene, before);
}

const hand = () => ({ position: new Vector3(0, 110, 170), quaternion: new Quaternion() });

describe.each(['contents', 'flick'] as const)('another folder is chosen, %s', (view) => {
  const start = () => {
    const scene = cabinet(view);
    scene.pull('one');
    scene.open('onea');
    run(scene, 4);
    return { scene, to: hand() };
  };
  const ends = (scene: CabinetScene, open: string) => {
    expect(scene.openFolder).toBe(open);
    expect(scene['spreads'].map(({ folderId }) => folderId)).toEqual([open]);
    const [spread] = scene['spreads'];
    expect(scene['isSettled'](spread!)).toBe(true);
  };

  it.each([0.1, 0.5, 0.9, 1.4, 3])('while a notebook is held for %s s', (time) => {
    const { scene, to } = start();
    scene.take('onea-2', { to });
    run(scene, time);
    scene.open('onec');
    run(scene, 6);
    expect(scene['isSettled'](scene['spreads'].find(({ open }) => open)!)).toBe(true);
    void scene.putBack('onea-2');
    run(scene, 0.4);
    // It can be seen going home.
    expect(scene.poseOf('onea-2')!.position.distanceTo(to.position)).toBeGreaterThan(3);
    expect(look(scene).has('onea-2')).toBe(true);
    run(scene, 4);
    ends(scene, 'onec');
  });

  it.each([0.1, 0.4, 0.9, 1.5])('and the notebook goes back %s s later', (time) => {
    const { scene, to } = start();
    scene.take('onea-2', { to });
    run(scene, 3);
    scene.open('onec');
    run(scene, time);
    void scene.putBack('onea-2');
    run(scene, 6);
    ends(scene, 'onec');
  });

  it.each([0.1, 0.9, 6])('in another drawer, and the notebook goes back %s s later', (time) => {
    const { scene, to } = start();
    scene.take('onea-2', { to });
    run(scene, 3);
    scene.pull('two');
    scene.open('twob');
    run(scene, time);
    void scene.putBack('onea-2');
    run(scene, 7);
    ends(scene, 'twob');
  });

  it.each(['onea', null])('and then %s, while the notebook goes home past it', (next) => {
    const { scene, to } = start();
    scene.take('onea-2', { to });
    run(scene, 1.5);
    scene.open('onec');
    run(scene, 6);
    void scene.putBack('onea-2');
    run(scene, 0.5);
    scene.open(next);
    run(scene, 8);
    if (next) ends(scene, next);
    else expect(scene['spreads']).toEqual([]);
  });

  it('and the first again, before the notebook is back', () => {
    const { scene, to } = start();
    scene.take('onea-2', { to });
    run(scene, 3);
    scene.open('onec');
    run(scene, 0.6);
    scene.open('onea');
    run(scene, 5);
    void scene.putBack('onea-2');
    run(scene, 3);
    ends(scene, 'onea');
  });
});

describe.each(['contents', 'flick'] as const)('a folder that goes home, %s', (view) => {
  it.each([0.2, 0.7, 1.1, 4])('%s s after it was opened', (time) => {
    const scene = cabinet(view);
    scene.pull('one');
    run(scene, 3);
    scene.open('oneb');
    run(scene, time);
    scene.open(null);
    run(scene, 4);
    expect(scene['spreads']).toEqual([]);
  });

  it('with its drawer shut behind it', () => {
    const scene = cabinet(view);
    scene.pull('one');
    scene.open('oneb');
    run(scene, 5);
    scene.pull(null);
    run(scene, 6);
    expect(scene['pulls']).toEqual([]);
  });
});

it('takes the lamp along when the open folder is elsewhere in a picture of another shape', () => {
  const [scene, fresh] = [cabinet('contents'), cabinet('contents')];
  const tall = { width: 420, height: 760 };
  fresh.fit(tall);
  for (const each of [scene, fresh]) {
    each.pull('one');
    each.open('onea');
    run(each, 4);
    each['light'](STEP);
  }
  scene.fit(tall);
  scene['light'](STEP);
  const [{ light, pose }, wanted] = [scene.hanging, fresh.hanging];
  expect(pose.position.distanceTo(wanted.pose.position)).toBeLessThan(0.01);
  expect(light.from.distanceTo(wanted.light.from)).toBeLessThan(0.01);
  expect(light.to.distanceTo(wanted.light.to)).toBeLessThan(0.01);
});
