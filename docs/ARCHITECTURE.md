# Architecture

Turner turns a public-domain text into a physical book you can pick up and read.

```
source text ──gutenberg──▶ Book ──typeset──▶ LaidOutBook ──PageRasterizer──▶ book ──▶ scene
                          (meaning)        (glyphs on pages)                (paper, boards)
```

| Package             | Responsibility                                                   | Depends on  |
| ------------------- | ---------------------------------------------------------------- | ----------- |
| `@turner/core`      | Shared types and units. No behaviour.                            | –           |
| `@turner/prose`     | Runs of styled text: whitespace, quotation marks, dashes         | core        |
| `@turner/gutenberg` | Project Gutenberg HTML/text → `Book`                             | core, prose |
| `@turner/notes`     | Notion pages and Markdown → `Book`                               | core, prose |
| `@turner/typeset`   | `Book` → `LaidOutBook`; draws pages to canvas                    | core        |
| `@turner/cover`     | Dust-jacket artwork from a painting and metadata → `CoverArt`    | core        |
| `@turner/paper`     | Paper simulation. Plain TypeScript, no renderer                  | core        |
| `@turner/book`      | Three.js book: binding, page blocks, page textures, page turning | core, paper |
| `@turner/scene`     | Desk, light, dust, camera, post-processing                       | core        |
| `@turner/reader`    | The app: wires everything together                               | all         |

`typeset` never imports three.js, and `book` never imports `typeset`; they meet at
`PageRasterizer`. Units and axes are defined in `packages/core/src/physical.ts`.

## Package entry points

```ts
// @turner/gutenberg — runs in Node and the browser
parseGutenbergHtml(html: string, overrides?: Partial<BookMeta>): Book;
parseGutenbergText(text: string, overrides?: Partial<BookMeta>): Book;

// @turner/notes — runs in Node and the browser; makes no requests
notionToBook(source: { page?: NotionPage; blocks: NotionBlock[] }, overrides?: Partial<BookMeta>, options?: PageOptions): Book;
markdownToBook(markdown: string, overrides?: Partial<BookMeta>, options?: PageOptions & MarkdownOptions): Book;
estimateLength(blocks: NotionBlock[]): LengthEstimate;   // for the size of a book that has not been typeset

// @turner/typeset — runs in Node and the browser
interface FontLoader { (file: string): Promise<ArrayBuffer> }
createTypesetter(options: { loadFont: FontLoader; style?: StyleOverrides; languages?: string[] }): Promise<Typesetter>;
interface Typesetter {
  layout(book: Book): LaidOutBook;
  drawPage(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
           book: LaidOutBook, pageIndex: number, widthPx: number): void;
}
// Drawing needs only the laid-out book and the fonts, never the source text.
createPageRasterizer(book: LaidOutBook, options: { loadFont: FontLoader }): Promise<PageRasterizer>;

// @turner/cover — browser canvas
loadJacketSpec(url: string): Promise<JacketSpec>;
composeJacket(spec: JacketSpec): Promise<JacketArt>;   // CoverArt plus the palette used

// @turner/paper — no DOM, no three.js
class SheetGroup { insert(sheet, index?); remove(sheet); step(dt); }  // keeps several sheets in order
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

// @turner/book — three.js
class BookObject extends THREE.Group {
  constructor(options: { dimensions: BookDimensions; rasterizer: PageRasterizer; cover: CoverArt });
  readonly state: BookState;                    // closed | opening | open | closing, spread
  open(): void; close(): void;
  goToPage(pageIndex: number): void; next(): void; previous(): void;
  update(dt: number): boolean;                  // whether anything changed
  addEventListener('spreadchange' | 'statechange' | 'motion', ...)
}
class BookInteraction {                         // pointer → grab, drag, flick, click
  constructor(book: BookObject, camera: THREE.Camera, element: HTMLElement);
  /** True while the pointer owns a page or cover, so that camera controls stand down. */
  readonly active: boolean;
}

// @turner/scene — three.js
class Study {                                   // the room, desk, lights and dust; desk top at y = 0
  constructor(options: { canvas: HTMLCanvasElement; quality?: 'low' | 'medium' | 'high' });
  readonly scene: THREE.Scene; readonly camera: THREE.PerspectiveCamera;
  readonly bookAnchor: THREE.Group;             // add the BookObject here
  setView(view: 'desk' | 'reading' | 'close', options?: { immediate?: boolean }): void;
  /** Nudges nearby dust, for instance when a page turns. World cm and cm/s. */
  disturbAir(position: THREE.Vector3, velocity: THREE.Vector3): void;
  setMood(mood: 'afternoon' | 'evening', options?: { immediate?: boolean }): void;
  setBookExtent(extent: { pageWidth: number; pageHeight: number; thickness: number }): void;
  resize(): void; render(dt: number): void; dispose(): void;
}
```

## Conventions

- Strict TypeScript, ES modules, no build step for packages: `exports` points at source.
- Comments explain what the code cannot: units, sources of formulas, reasons for constants.
- Every third-party asset is listed in `docs/CREDITS.md` with its source, author and licence.
  Only public-domain, CC0, OFL or permissively licensed material is accepted.
