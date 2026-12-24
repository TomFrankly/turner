# Architecture

Octavo turns a public-domain text into a physical book you can pick up and read.

```
source text ──gutenberg──▶ Book ──typeset──▶ LaidOutBook ──PageRasterizer──▶ book ──▶ scene
                          (meaning)        (glyphs on pages)                (paper, boards)
```

| Package             | Responsibility                                                   | Depends on      |
| ------------------- | ---------------------------------------------------------------- | --------------- |
| `@octavo/core`      | Shared types and units. No behaviour.                            | –               |
| `@octavo/gutenberg` | Project Gutenberg HTML/text → `Book`                             | core            |
| `@octavo/typeset`   | `Book` → `LaidOutBook`; draws pages to canvas                    | core            |
| `@octavo/cover`     | Dust-jacket artwork from a painting and metadata → `CoverArt`    | core            |
| `@octavo/paper`     | Paper simulation. Plain TypeScript, no renderer                  | core            |
| `@octavo/book`      | Three.js book: binding, page blocks, page textures, page turning | core, paper     |
| `@octavo/scene`     | Desk, light, dust, camera, post-processing                       | core            |
| `@octavo/reader`    | The app: wires everything together                                | all             |

`typeset` never imports three.js, and `book` never imports `typeset`; they meet at
`PageRasterizer`. Units and axes are defined in `packages/core/src/physical.ts`.

## Package entry points

```ts
// @octavo/gutenberg — runs in Node and the browser
parseGutenbergHtml(html: string, overrides?: Partial<BookMeta>): Book;
parseGutenbergText(text: string, overrides?: Partial<BookMeta>): Book;

// @octavo/typeset — runs in Node and the browser
interface FontLoader { (file: string): Promise<ArrayBuffer> }
createTypesetter(options: { loadFont: FontLoader; style?: Partial<BookStyle> }): Promise<Typesetter>;
interface Typesetter {
  layout(book: Book): LaidOutBook;
  drawPage(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
           book: LaidOutBook, pageIndex: number, widthPx: number): void;
}
// Drawing needs only the laid-out book and the fonts, never the source text.
createPageRasterizer(book: LaidOutBook, options: { loadFont: FontLoader }): Promise<PageRasterizer>;

// @octavo/cover — browser canvas
composeJacket(spec: JacketSpec): Promise<CoverArt>;

// @octavo/paper — no DOM, no three.js
class PaperSheet {
  constructor(options: PaperSheetOptions);
  readonly columns: number; readonly rows: number;
  /** xyz triples, row-major; column 0 is the bound edge, row 0 the head. Book-local cm. */
  readonly positions: Float32Array;
  grab(u: number, v: number): void;            // 0..1 from the spine, 0..1 from the head
  dragTo(x: number, y: number, z: number): void;
  release(): void;
  setSupport(surface: SupportSurface): void;   // what the sheet collides with
  step(dt: number): void;
  readonly atRest: boolean;
}

// @octavo/book — three.js
class BookObject extends THREE.Group {
  constructor(options: { dimensions: BookDimensions; rasterizer: PageRasterizer; cover: CoverArt });
  readonly state: BookState;                    // closed | opening | open | closing, spread
  open(): void; close(): void;
  goToPage(pageIndex: number): void; next(): void; previous(): void;
  update(dt: number): void;
  addEventListener('spreadchange' | 'statechange', ...)
}
class BookInteraction {                         // pointer → grab, drag, flick, click
  constructor(book: BookObject, camera: THREE.Camera, element: HTMLElement);
  /** True while the pointer owns a page or cover, so that camera controls stand down. */
  readonly active: boolean;
}

// @octavo/scene — three.js
class Study {                                   // the room, desk, lights and dust; desk top at y = 0
  constructor(options: { canvas: HTMLCanvasElement; quality?: 'low' | 'medium' | 'high' });
  readonly scene: THREE.Scene; readonly camera: THREE.PerspectiveCamera;
  readonly bookAnchor: THREE.Group;             // add the BookObject here
  setView(view: 'desk' | 'reading' | 'close', options?: { immediate?: boolean }): void;
  /** Nudges nearby dust, for instance when a page turns. World cm and cm/s. */
  disturbAir(position: THREE.Vector3, velocity: THREE.Vector3): void;
  resize(): void; render(dt: number): void; dispose(): void;
}
```

## Conventions

- Strict TypeScript, ES modules, no build step for packages: `exports` points at source.
- Comments explain what the code cannot: units, sources of formulas, reasons for constants.
- Every third-party asset is listed in `docs/CREDITS.md` with its source, author and licence.
  Only public-domain, CC0, OFL or permissively licensed material is accepted.
