# Turner

Read public-domain books as physical objects. A hardcover lies on a wooden desk in the afternoon sun; open it, take
hold of a page anywhere, and turn it. The text is properly typeset, the paper is simulated, and the dust in the light
moves when a page goes by.

![A page being turned, seen from above](docs/images/turning.webp)

The first book is Edith Wharton's _The Age of Innocence_ (1920).

![The closed book on the desk](docs/images/desk.webp)

## Run it

You need Node 20.19 or newer and a browser with WebGL 2.

```sh
npm install
npm run dev
```

| To              | Do this                                            |
| --------------- | -------------------------------------------------- |
| Open the book   | Click or drag the cover                            |
| Turn a page     | Drag it, flick it, click it, or use the arrow keys |
| Find a chapter  | Press `C`, or move the pointer to the bottom edge  |
| Change the type | Press `+`, `-` or `T`                              |
| Look around     | Right-drag or Shift-drag; scroll to zoom           |
| Close the book  | Press `Esc`                                        |

`#page=37` in the address opens a printed page. `?stage=air` reads in the air instead of at the desk. `?quality=low`, `medium` or `high` sets the rendering quality.

## How it works

```
source text ──gutenberg──▶ Book ──typeset──▶ LaidOutBook ──▶ book ──▶ scene
```

- **[gutenberg](packages/gutenberg)** reads Project Gutenberg HTML or text into a semantic model, and restores
  typographic quotes and dashes.
- **[typeset](packages/typeset)** sets that model as a book: HarfBuzz shaping, Knuth–Plass line breaking,
  hyphenation, hanging punctuation, drop caps, running heads, and pagination without widows or orphans. It has no
  dependency on three.js and is useful by itself.
- **[paper](packages/paper)** simulates bound sheets of paper that bend but hardly stretch. Plain TypeScript, no renderer.
- **[book](packages/book)** is the three.js hardcover: boards, spine, page blocks, turning leaves.
- **[scene](packages/scene)** is the desk, window light, dust and camera.
- **[cover](packages/cover)** designs a dust jacket from a painting, or from a pattern when there is none.
- **[reading](packages/reading)** is one book being read, at a desk or in the air, inside any three.js page.
- **[reader](apps/reader)** joins them.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the interfaces, and [docs/ADDING_A_BOOK.md](docs/ADDING_A_BOOK.md)
shows how to add a title.

## Limits

- Only English text has been tested. Footnotes stay where the source puts them, and illustrations are dropped.
- Developed and tested in Chromium.

## Roadmap

- More books, with footnotes and illustrations.
- A virtual bookshelf for browsing a library held in a database such as SQLite or Notion, and opening any book from it.

## Credits and licence

Code is under the [MIT licence](LICENSE). Typefaces, textures, models and paintings are listed in
[docs/CREDITS.md](docs/CREDITS.md) with their own licences.

The typesetter stands on [HarfBuzz](https://github.com/harfbuzz/harfbuzzjs) and the TeX hyphenation patterns packaged by
[hyphen](https://github.com/ytiurin/hyphen), and its line breaking follows Knuth and Plass, _Breaking Paragraphs into
Lines_ (1981). Rendering uses [three.js](https://threejs.org), [postprocessing](https://github.com/pmndrs/postprocessing)
and [N8AO](https://github.com/N8python/n8ao).
