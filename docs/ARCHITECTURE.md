# Architecture

Turner turns a public-domain text into a physical book you can pick up and read.

```
source text ──gutenberg──▶ Book ──typeset──▶ LaidOutBook ──PageRasterizer──▶ book ──▶ scene
                          (meaning)        (glyphs on pages)                (paper, boards)
```

| Package               | Responsibility                                                   | Depends on                     |
| --------------------- | ---------------------------------------------------------------- | ------------------------------ |
| `@turner/core`        | Shared types and units. No behaviour.                            | –                              |
| `@turner/prose`       | Runs of styled text: whitespace, quotation marks, dashes         | core                           |
| `@turner/gutenberg`   | Project Gutenberg HTML/text → `Book`                             | core, prose                    |
| `@turner/notes`       | Notion pages and Markdown → `Book`                               | core, prose                    |
| `@turner/typeset`     | `Book` → `LaidOutBook`; draws pages to canvas                    | core                           |
| `@turner/cover`       | Dust-jacket artwork from a painting and metadata → `CoverArt`    | core                           |
| `@turner/paper`       | Paper simulation. Plain TypeScript, no renderer                  | core                           |
| `@turner/book`        | Three.js book: binding, page blocks, page textures, page turning | core, paper, scene             |
| `@turner/scene`       | Desk, light, dust, camera, post-processing                       | core                           |
| `@turner/reading`     | One book being read on a desk or in the air, inside any host     | book, scene, typeset           |
| `@turner/cabinet`     | Three.js: filing cabinets of notebooks, and browsing in them     | library, cover, shelf, scene   |
| `@turner/editing`     | Writing in an open book                                          | reading, typeset               |
| `@turner/experience`  | Shelves or cabinets and a book in one element, with controls     | reading, shelf, cabinet, cover |
| `@turner/reader`      | The app: one book on a desk, and its address                     | experience                     |
| `@turner/library-app` | The app: a shelf of books to read, and its address               | experience                     |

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
  /** Takes the camera over from another one, and hands it back. */
  arriveFrom(pose: CameraPose, seconds: number): void; leaveTo(pose: CameraPose, seconds: number): void;
  resize(): void; render(dt: number): void; dispose(): void;
}
// @turner/scene/rig is the camera and its controls without the room.

// @turner/reading — three.js, inside a host
class ReadingSession extends THREE.EventDispatcher {  // layout, phase, place, motion, hold, landed
  constructor(options: {
    host: { renderer; camera; element; anchor?; views? };
    stage: 'desk' | 'air';
    text: ReadingText;                          // a manifest, or { id, title, author, book: Book, … }
    cover: JacketArt; coverFor?(size): Promise<JacketArt>;
    type?: TypeChoices; layouts?: LayoutService; layout?: Layout;
    startAt?(folios): number | undefined; onLink?(href: string): void;
  });
  readonly ready: Promise<LayoutSummary>;       // the closed book can be shown and moved before this
  open(): void; close(): void; advance(direction: 1 | -1): void; goToPage(pageIndex: number): void;
  setType(type: TypeChoices): Promise<void>;    // the same words stay in view
  arriveFrom(pose: ClosedBookPose, options?: { camera?: CameraPose; open?: boolean }): Promise<boolean>;
  leaveTo(pose: ClosedBookPose, options?: { camera?: CameraPose }): Promise<boolean>;
  // `hand: true` in either says that the pose is that of a hand before the camera, not a shelf.
  // `voyage` in either plans the way itself, for a host that moves the eye along with the book.
  step(dt: number): boolean; readonly needsHost: boolean; render(): void;
  resize(): void; dispose(): void;
}
// @turner/reading/sound is optional, and fetches nothing until `prepare` or `unlock`.
```

## Reading inside a host

The host owns the page, the canvas, the renderer and the clock. Every frame it does this:

```ts
if (session.step(dt)) {
  if (session.needsHost) drawHost(dt); // to the canvas, not to a render target
  session.render(); // lays the book over it in the air; does nothing at a desk
}
```

**In the air** the host passes its own `renderer`, `camera` and `element`. The book has a scene and lights of
its own, and floats over a dimmed, blurred copy of the host's picture. Once that copy has been made `needsHost`
is false until the book leaves.

**At a desk** the book joins the host's scene. `anchor` is where it lies, `camera` sees it and `views` directs that
camera; a `Study` supplies all of them (`bookAnchor`, `camera`, the study itself). A host with a scene of its own,
such as a shelf, gives `camera` to `arriveFrom` and `leaveTo` for the view to continue from its camera. Poses are in
the world of the scene that the book is read in.

A book from a shelf changes hands within one frame:

1. Give the text a `binding`, `(leafCount) => bindingOf(book, leafCount)`, or it will not be the size it was.
2. Create the session, call `arriveFrom` with the pose and size of the book on the shelf, and only then hide that one.
   The pose is read in every step, so the book may be taken over while the shelf is still moving it.
3. To return it, await `leaveTo` with the same kind of pose. If that gives `true`, show the shelf's book and
   `dispose` the session. It gives `false` when something else was asked of the session meanwhile.

With `standIn` set on the host, the two dissolve into each other over the first and last `DISSOLVE` of the way
(`session.distance`), so the shelf's book has to be shown for that long. `Visit` in `@turner/experience` does all this.

`ClosedBookPose.position` is the middle of the back cover; +x runs to the fore-edge, +y out of the front cover and
+z to the foot.

Among other content, set `study.controls.wheelAtDesk = false`, so that the wheel scrolls past a closed book.

Text is set in a worker, or on the page's own thread in slices of a few milliseconds where workers are blocked.
The slices are longer while a reader has the book in the hand and nothing to do but wait.
WebAssembly is needed either way: `requireWebAssembly()` explains itself if it is blocked. Pass `text.loadImage` if
the pictures in a text are not at plain URLs.

Phones end a page that takes too much memory. `QUALITY` in `@turner/scene` says how much each quality may spend on pages,
covers, shadows and the picture itself; `low` is for devices with a coarse pointer. Whatever has been sent to the
graphics card is let go of in main memory, and while a book is read in the air the buffers for drawing the shelves are
given back. In Chromium at 390 × 660 px and 3 device pixels per pixel, with the sample collections, the shelves in their
room take about 240 MB and a filing cabinet 170 MB; an open book after 50 turns 450 MB, an open notebook after 20
turns 290 MB.

## A library in one element

```ts
import '@turner/experience/style.css';
import { LibraryExperience } from '@turner/experience';

const library = new LibraryExperience(element, {
  books, // ShelfBook[]
  loadText: (book) => fetchBook(book.id), // Promise<Book | string>, a string being the URL of its JSON
  canRead: (book) => book.readable, // the others show only their covers
  loadImage: (book, src) => fetchImage(book.id, src),
  openPage: (book) => showPage(book.id),
  pageLabel: 'Open its page', // the words on the button for `openPage`
  coverUrl: (id, failed) => freshAddress(id), // when the picture at a `coverUrl` could not be fetched
  iconUrl: (id, failed) => freshAddress(id), // the same for an `icon`
  setting: 'plain', // or 'room'
  chooseSetting: true, // offers the reader both
  comeBack: true, // begins with the book that was open when the page was last in use
  memoryPrefix: 'one-of-several', // keeps the choices about these shelves apart from those of others
  way: 'auto', // or 'full', 'light'; left out, it is 'light' and the reader is not offered the choice
  saver: (book) => saverFor(book.id), // a `BookSaver`, for books that the reader may write in
});
library.setBooks(books); // when they change; waits until no book is in hand
library.setMood('evening');
library.open(id);
library.dispose();
```

The element needs a size of its own; styles and keys keep to it. There is one canvas and one renderer: the book is
laid over the shelves. Nothing depends on the address of the page. The text begins to be set the moment a book is
taken, and the cover opens when the book has arrived and its first pages have been drawn. `take`, `place` and `return`
events let a host keep an address up to date, as `apps/library` does.

What only reading takes is in a module of its own (`bench.ts`), fetched once the shelves have been at rest for a moment
or when a book is taken, whichever is first. Nothing is drawn while nothing changes: neither resting shelves nor an open
book in the air. At the desk, where dust and candle move, about 15 pictures a second are drawn when the reader has done
nothing for four seconds.

`apps/library` has three collections: the classics listed in `books/library.json`, the notes in `notes/`, and invented
notes in a filing cabinet, from `packages/notes/fixtures/cabinet`. It changes between the first two with `setBooks`.

**A filing cabinet** takes the place of the shelves with `furnishing: 'cabinet'` and a `filing`, which says what is in
which drawer and folder; see [BOOKSHELF.md](BOOKSHELF.md#the-filing-cabinet). Reading, the desk, light, quality and
place-keeping are the same for both. What differs between them is behind `Furniture` (`furniture.ts`), which `Bookshelf`
and `FilingCabinet` implement; the code of the cabinet is fetched only where there is one. Back, by its button, Escape or
a pinch, goes one step: from the notebook to its folder, the drawer, the room. With `comeBack`, a page that is loaded again
begins in the same drawer and folder, or with the notebook that was open.

**The cabinet's desk** (`WritingDesk`) is part of the cabinet's scene, so the full way there needs none of what is described
below for the study. When a notebook is taken, the desk comes up behind the reader, just out of the picture and clear of the
open drawer and the folder that hangs over it (`standBefore`), so the way is short and needs hardly a turn. `Carry` leads one
camera there, and `Descent` moves it and the notebook by one clock: the notebook is held before the eye at first, so that it
all but rests in the picture while the room goes by, and then sinks onto the desk. The way back is the same in reverse, down
to the notebook's place in the folder, or as far as the hand where it has to be threaded in. A click, a tap, Enter or Space
speeds it up and Escape turns it round, both without a jolt.

The desk's lamp is the only spotlight with shadows beside that of the window. It is lent (`BankersLamp.lend`) to the folder
in the air and to the notebook on its way, so that one more costs nothing. Its shadow map has 512 to 2048 pixels each way, by
quality, and is drawn anew only when something under it moves.
The sun and the evening lamp of the cabinets are out for a reader who looks at the desk. An open notebook is to the right of
the middle by as much as there is room, for the lamp to be in the picture (`frameAtDesk`).

**New notes and drawers** are offered if the host passes a `filer` that can make them; its methods are looked up each time
the books are set and after each rejection, whose message is shown to the reader. A title is drawn on a cover (`NewNote`) or
a card (`DrawerLabel`), and typed into a real `<input>` that nobody sees (`TitleField`), so that phone keyboards, input
methods, pasting and screen readers work as ever. It gets the focus within the click. What was made is filed here at once
(`refile.ts`) and replaced by what the host's next `setBooks` says.

**Writing** is offered in a book for which there is a `saver`, if `loadText` gives the book itself, not a URL, and it has
blocks marked `editable`. There is no mode to choose: a press on the text of such a book places the caret there. A `Writer` of
`@turner/editing` works on the session for as long as the book is open, and `Writing` in this package says when there is a
caret. Until then it is ready but shows nothing: it knows the places of the lines, and has its editor loaded in idle time.
Putting the book back hands over what is left to save, and waits for nothing. If the saver fails for good, the book can only
be read from then on, and its message is shown.

What is typed is in the document at once, or, until the editor is loaded, in a plain field that is replayed to it. Pages follow
when they can, with the latest text only, and it is saved without them: a layout that is late, given up or fails costs no
letter. Only what goes by the lines waits for them, such as an arrow up. "Saved" is shown when the saver has everything
(`Writer.pending`). `packages/editing/test/typing.test.ts` types at random with pages and editor that come at random.

With `mentionable` the text can mention the host's other books; their ids then go to the saver as those of pages.

Who gets a press on an open page that can be written on:

- **The page:** a strip along the fore-edge, from head to foot, as wide as the outer margin and never less than 44 px, and the
  corners with what lies beside them. It turns there by a click, however long, a drag or a tap, whether or not
  there is a caret. A finger that moves sideways turns it from anywhere, and so does a mouse with Ctrl or ⌘ held.
- **A link:** a click follows it, unless there is a caret; then only with Ctrl or ⌘. A drag selects its words.
- **The box of a to-do:** a click ticks it, and brings no caret.
- **The text:** everything else, up to the spine. The caret goes to the nearest letter, or, well below the last line, into a new
  paragraph. That exists for the source only once something is in it, so a click alone changes nothing. A mouse selects by
  dragging, a finger after resting.
- **The title,** on its page and over a text that has no name of its own, is text too. It is one block with two places; the
  caret is in the one in view.
- Pages without text before the end of the book, such as the contents, are as in any other book.

`Enter` places the caret in the page in view. Escape goes to the `Writer` first; it calls `onExit` when it has nothing of its
own to close, and the caret goes. A click beside the book does the same. The next Escape puts the book back. The field has
the focus within the press, or phones would not show their keyboard; what is typed before the editor is there is
typed into a plain one and handed on.

**Type** is the reader's choice, and the size holds for every book. Typeface, paper (plain, ruled or dotted) and the space
between lines are remembered apart for notes in a cabinet, so that they can be in handwriting and novels in print. With
`type` a host says how these three are until the reader chooses; its defaults are never remembered as choices. A reader's
own TTF or OTF file is kept in IndexedDB of the browser (`ownHand` in `@turner/reading`) and is not sent anywhere.

**The full way** has two rooms, the library and the study, on one renderer. Drawing both in one scene would double the
lights in every material, so they are joined by a turn of the reader's head instead (`Passage`):

- One path for the eye runs from the view of the shelves to the view of the desk, in one space; the study is placed in
  that space so that the sun falls the same way in both rooms. The book is held before the eye all the while.
- In the fastest part of the turn the last picture of one room is kept, and turns on with the eye while the other
  room comes in behind its edge. Everything but the book is smeared by the motion (`Crossing`), so that no edge shows
  and only one room is drawn in a frame, but for the one in which the picture is kept.
- The book in the hand is the shelf's before that and the session's after it. The two are in the same place, and dissolve
  into each other. Then the book leaves the hand for the desk.
- The way back is the same path in reverse. It can be turned back at any point; the room does not change for as long as
  the book is away from the hand.
- With reduced motion there is no turn: one view dissolves into the other.

**Before the first book is taken** everything that it needs for the first time is made ready, once the shelves have been
shown and rest: programs, textures, the page simulation, a blank book, and the desk if it is wanted. This is written as
generators (`Preparation` in `@turner/scene/warm-up`) that are given a few milliseconds of each frame. `ReadingStudio`
keeps what later books share. Large pictures go to the graphics card in strips. `npm run hitches -w @turner/library-app`
fails if taking a book holds up the page's thread for longer than a frame may last.

**Nobody waits for work that can be done earlier, or later.** The first pages of a long book are set by themselves
(`Typesetter.openingSteps`) and shown while the rest is set behind them; the whole is bound in when the book lies still.
The text of a book is fetched while the pointer rests on it, and what writing begins with is made ready while the note is
read. After an edit only what has changed is set and painted, before anything else that waits to be. `npm run speed -w
@turner/library-app` times all of this.

## Conventions

- Strict TypeScript, ES modules, no build step for packages: `exports` points at source.
- Comments explain what the code cannot: units, sources of formulas, reasons for constants.
- Every third-party asset is listed in `docs/CREDITS.md` with its source, author and licence.
  Only public-domain, CC0, OFL or permissively licensed material is accepted.
