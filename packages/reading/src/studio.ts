import { BookObject, PaperSheet, prepareMaterials } from '@turner/book';
import { notebookDimensions } from '@turner/cover/notebook-size';
import { type Preparation, warmUp } from '@turner/scene/warm-up';
import {
  type Camera,
  HalfFloatType,
  type Object3D,
  PerspectiveCamera,
  type Scene,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { Compositor } from './air/compositor.ts';
import { AirScene } from './air/light.ts';
import { ContactShadow } from './stage.ts';

/** Milliseconds of simulation in one piece of work. */
const PRACTICE = 4;

export interface StudioOptions {
  /** Pixels each way for shadows in the air. */
  shadowMap?: number | undefined;
  /** For the edges of a book in the air. */
  samples?: number | undefined;
  /** What will be read: bound books, the default, or notebooks on a coil of the usual size. */
  binding?: 'bound' | 'coil' | undefined;
}

/**
 * What one book after another is read with on a renderer: the light in the air, and a blank book that nobody
 * sees, for whose sake programs and textures stay on the graphics card. Drawing a book for the first time without
 * them can take a second. A session works without a studio too, or with one that is not yet ready.
 */
export class ReadingStudio {
  readonly samples: number | undefined;
  readonly #renderer: WebGLRenderer;
  readonly #shadowMap: number | undefined;
  readonly #coil: boolean;
  #air: AirScene | undefined;
  #dummy: BookObject | undefined;
  #shadow: ContactShadow | undefined;
  #compositor: Compositor | undefined;
  /** Stands for the targets that books are drawn to. */
  readonly #trial = new WebGLRenderTarget(1, 1, { type: HalfFloatType });

  constructor(renderer: WebGLRenderer, options: StudioOptions = {}) {
    this.#renderer = renderer;
    this.#shadowMap = options.shadowMap;
    this.#coil = options.binding === 'coil';
    this.samples = options.samples;
  }

  get air(): AirScene {
    return (this.#air ??= new AirScene(this.#shadowMap));
  }

  /** What a book needs to be read in the air. The last piece spoils what is on the canvas. */
  *prepare(): Preparation {
    this.#compositor = new Compositor(this.#renderer, {
      size: new Vector2(16, 16),
      samples: this.samples,
    });
    const compiled = this.#compositor.compile();
    yield;
    const { air } = this;
    yield* air.prepare(this.#renderer);
    yield;
    const camera = new PerspectiveCamera(30, 1, 1, 1000);
    camera.position.set(0, 60, 40);
    camera.lookAt(0, 0, 0);
    yield* this.prepareIn(air, air, camera);

    yield compiled;
    this.#compositor.render(air, camera, { veil: 0.5, opacity: 0 });
  }

  /** The engine makes code fast that has run a few times. A book can be taken without this. */
  *practise(): Preparation {
    while (!PaperSheet.warmUp(PRACTICE)) yield;
    for (let i = 0; i < 4; i++) {
      const book = blankBook(this.#coil);
      yield;
      yield* turnPage(book);
      book.dispose();
      yield;
    }
  }

  /** Has the parts of a new book known to the renderer before it is drawn, which takes a while the first time. */
  introduce(book: Object3D, camera: Camera, scene: Scene = this.air): void {
    const renderer = this.#renderer;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.#trial);
    renderer.compile(book, camera, scene);
    renderer.setRenderTarget(target);
  }

  /** The same for a book that lies in some other scene, with the lights of that one. */
  *prepareIn(scene: Scene, anchor: Object3D, camera: Camera): Preparation {
    if (!this.#dummy) {
      yield* prepareMaterials();
      this.#dummy = blankBook(this.#coil);
      yield;
      yield* turnPage(this.#dummy);
    }
    this.#shadow ??= new ContactShadow();
    for (const part of [this.#dummy, this.#shadow]) {
      anchor.add(part);
      const work = warmUp(this.#renderer, part, scene, camera);
      for (;;) {
        const { value, done } = work.next();
        if (done) break;
        // It must not be seen by anyone who draws the scene in between.
        part.removeFromParent();
        yield value;
        anchor.add(part);
      }
      part.removeFromParent();
    }
  }

  dispose(): void {
    this.#air?.dispose();
    this.#dummy?.dispose();
    this.#shadow?.geometry.dispose();
    this.#shadow?.material.dispose();
    this.#compositor?.dispose();
    this.#trial.dispose();
  }
}

/** Open, so that a page can be turned. */
function blankBook(coil: boolean): BookObject {
  const leafCount = 40;
  const panel = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    canvas.getContext('2d')!.fillRect(0, 0, 4, 4);
    return canvas;
  };
  const bound = {
    dimensions: {
      pageWidth: 14,
      pageHeight: 21,
      leafCount,
      leafThickness: 0.012,
      boardThickness: 0.28,
      boardSquare: 0.3,
    },
    cover: {
      front: panel(),
      spine: panel(),
      back: panel(),
      clothColor: '#444444',
      endpaperColor: '#cccccc',
    },
  };
  const colors = { plastic: '#444444', inside: '#444444', coil: '#444444' };
  const spiral = {
    dimensions: notebookDimensions(leafCount),
    cover: { front: panel(), ...colors },
  };
  return new BookObject({
    ...(coil ? spiral : bound),
    rasterizer: { pageCount: 2 * leafCount, aspect: 1.5, rasterize: async () => panel() },
    initialPage: 20,
    initiallyOpen: true,
    textures: { draftWidth: 4, fineWidth: 4 },
  });
}

/** With a page in the air there is one of everything. */
function* turnPage(book: BookObject): Preparation {
  book.next();
  // It leaves the stack, and then it moves.
  book.update(0);
  yield;
  book.update(1 / 60);
  yield;
}
