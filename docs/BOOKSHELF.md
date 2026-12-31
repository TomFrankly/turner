# The bookshelf

A collection of books, shown as a real bookcase, or as a room of them when there are many. Take a book down and read it.

## Two ways to read

- **Full.** The camera and the book travel from the shelf to the desk; the book lies down and opens there.
- **Light.** The book leaves the shelf and opens in the air in front of it. No desk is loaded. This suits small frames,
  slower machines and embedding in other pages.

Closing the book returns it to its place on the shelf in both. In `npm run dev:library` the reader chooses under
“Shelves”, and `?way=full` or `?way=light` in the address decides for a reader who has not. The desk is fetched only for
the full way, once the shelves are in view; until it has come, or if it cannot, books open the light way.

## The filing cabinet

Notes can be kept in a filing cabinet instead: a drawer for each tag, in it coloured folders for ranges of the alphabet,
and in these the notes as spiral notebooks. A note with several tags is in several drawers, and one without is under
“Unfiled”. `npm run dev:library` shows one with invented notes under “Filing cabinet”, or at `?shelves=cabinet`.

| To               | Do this                                                      |
| ---------------- | ------------------------------------------------------------ |
| Go in            | Click a drawer, a folder, a notebook; or spread two fingers  |
| Go back one step | Press `Esc`, click beside it, use the button above, or pinch |
| Look along       | Drag, swipe or scroll                                        |
| Find a note      | Type its title                                               |
| Write in a note  | Click its text, or press `Enter`; `Esc` when you are done    |
| Begin a note     | Take the blank notebook of a drawer or folder, or press `N`  |
| Make a drawer    | Click a blank label                                          |
| Rename a drawer  | Click its label once you are at the drawer                   |
| Change its icon  | Click the icon, or its place, while its label is written on  |
| Do either        | Click a drawer with the right button, or keep a finger on it |

An open folder hangs in the air over its drawer with a list of its notes, or its notebooks are flicked through: “Folders” under “View”
decides, and is remembered. So is “Read”. **At the desk**, a notebook is carried down to a writing desk, and is
read and written in by the light of a banker's lamp; a click on the lamp switches it. A click, `Enter` or `Space` on the way
shortens it, and `Esc` turns back. **In midair**, it opens in
the air. The desk stands in the same room as the cabinet. It is a small one, drawn without a photograph of its own, and so is
the default everywhere.

Titles are typed where they are read: on the cover of the blank notebook, and on the card in its brass frame. `Enter` keeps
them, `Esc` leaves things as they were. The notebook then opens and can be written in. In the app, new notes and
drawers last until the page is loaded again; a host that passes a `Filer` can keep them.

The icon of a drawer is an emoji, chosen from all of them or found by its name. A picture that comes from elsewhere is
replaced by it. In the list for screen readers, the key for menus opens that of a drawer.

`file` of `@turner/library` sorts notes into drawers and folders.

## Parts

```
source ──▶ ShelfBook[] ──arrange──▶ LibraryArrangement ──▶ shelf ──take──▶ reading
```

| Package              | Responsibility                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| `@turner/library`    | Sources (JSON, SQLite, Notion rows), derived book sizes, sorting, grouping, arrangement. No DOM, no three.js |
| `@turner/shelf`      | Three.js: bookcases, books, browsing and taking a book down                                                  |
| `@turner/cabinet`    | Three.js: filing cabinets, their drawers and folders, and browsing them                                      |
| `@turner/reading`    | Opens a book, on the desk or in the air                                                                      |
| `@turner/experience` | The shelf or cabinet and the open book together, in any element                                              |
| `apps/library`       | The same as a page of its own                                                                                |
| `apps/notion`        | The library as a Notion custom block                                                                         |

The shelf and an opened book show the same design: `TakenBook.artwork()` composes at reading resolution what the shelf
paints small. Books of 24 pages or fewer are stapled pamphlets, about 0.3 cm thick; `bindingOf` gives a `BookObject` the
same shape and size.

The types that join them are in `packages/core/src/library.ts`.

## Entry points

```ts
// @turner/library
deriveSize(book: ShelfBook): BookSize;               // deterministic: the same book is always the same size
arrange(books: ShelfBook[], options?: ArrangeOptions): LibraryArrangement;
jsonSource(url: string): LibrarySource;
fromRows(rows: Iterable<Row>, mapping: ColumnMapping): ShelfBook[];   // SQLite, CSV or Notion rows
interface Filer {                                    // what the source of a cabinet can do; the rest is not offered
  createNote?(note: { title; tagIds; color? }): Promise<ShelfBook>;
  createTag?(tag: { title; color?; icon? }): Promise<FilingTag>;
  renameTag?(id: string, title: string): Promise<void>;
  setTagIcon?(id: string, emoji: string): Promise<void>;
}

// @turner/shelf
class ShelfScene {
  /** Books are designed by `@turner/cover`; `artwork` supplies finished jackets instead, where there are any. */
  constructor(options: { arrangement; books: ShelfBook[]; artwork?: ArtworkSource; setting?: 'room' | 'plain'; mood?; quality? });
  readonly object: THREE.Group;
  setArrangement(arrangement, books): void;           // books slide to their new places
  pick(raycaster): string | null;  hover(bookId | null): void;
  /** Lifts a book out and hands over its world pose, so that a real `BookObject` can take its place. */
  take(bookId, options?: { to?: Pose }): TakenBook;  putBack(bookId, options?: { from?: Pose }): Promise<void>;
  /** Paints and moves what is due, for the view about to be rendered. False if the picture is unchanged. */
  update(dt, view: { renderer: WebGLRenderer; camera: PerspectiveCamera }): boolean;
  dispose(): void;
}
class ShelfStage {}                                   // renderer, scene, camera and browser for one canvas
class ShelfBrowser {}                                 // camera and input: pan along the wall, step to a bookcase, focus a book
```

## In a Notion custom block

Each row of a data source is a book. Custom blocks run in a sandboxed frame with constraints that shape the design:

- Web Workers are blocked, so typesetting and page drawing must also run on the main thread, in slices short enough to keep
  animation smooth.
- Scripts must ship with the block. Requests go only to the block's own origin and to origins the workspace approves.
- A query returns at most 999 rows, without a cursor.
- An inline block can be small. The light way of reading is the default there.
