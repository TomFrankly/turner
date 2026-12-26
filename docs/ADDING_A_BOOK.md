# Adding a book

A book is data: a text, a manifest that points to it, and a line in the list of books. A cover is designed for it unless
it has one of its own. This example adds _Persuasion_, number 105 at Project Gutenberg. [Notes](#notes) need less.

**1. Import the text.** This fetches the book once, keeps the source, and writes `books/persuasion/book.json`.
`--verbose` also lists everything that was left out.

```sh
npm run ingest -- 105 --out books/persuasion --verbose
```

Choose an edition whose every part is in the public domain in the United States: beware of modern introductions, notes,
translations and illustrations, and of the few texts there that are marked as copyrighted.

**2. Correct what needs it** in `books/overrides/105.json`, then run the command again on `books/persuasion/source.html`.
Corrections are found by the book's number at Project Gutenberg, so they apply wherever the book is written, and there are
some for books that are not in this repository. The year of first publication is seldom in the source.

```json
{
  "meta": { "year": 1817 },
  "dropSections": ["Appendix"]
}
```

`sectionKinds` says what a section is where the parser guesses wrong. `capitalsForItalics` is for old transcriptions that
have "I DO mind" for "I _do_ mind": it turns capitals into italics, but for the phrases in `keep`, such as the wording of a
sign, and restores the capitals of `names` that occur nowhere else. See `BookOverrides` in `packages/gutenberg`. If other
books could have the same fault, mend the parser instead, with a test.

**3. Read it.** Check the printed outline against the book's own contents, then look at the openings, verse, letters,
notes and last pages. `npx tsx packages/typeset/scripts/report.ts books/persuasion/book.json` prints the number of pages
and statistics on the setting: loose lines, hyphenation, widows and orphans.

To use a book elsewhere, for example in a [Notion database](NOTION.md), stop here: any directory will do for `--out`, and
`book.json` is all that is needed.

**4. Add a manifest**, `library/persuasion.json`:

```json
{
  "id": "persuasion",
  "title": "Persuasion",
  "author": "Jane Austen",
  "book": "../books/persuasion/book.json",
  "pages": 260
}
```

`pages` is the finished page count, which gives the closed book its true thickness before the text has been set.
Optional fields are `cover` and `style`, which overrides the typesetter's defaults.

**5. Put it on the shelf** in `books/library.json`, with the same `pageCount` and the word count that was printed in the
first step:

```json
{
  "id": "persuasion",
  "title": "Persuasion",
  "author": "Jane Austen",
  "year": 1817,
  "language": "en",
  "pageCount": 260,
  "wordCount": 83000,
  "category": "Fiction",
  "text": { "kind": "manifest", "url": "../library/persuasion.json" },
  "url": "https://www.gutenberg.org/ebooks/105"
}
```

Entries whose text is `{ "kind": "gutenberg", "id": "…" }` stand on the shelf with their covers, but cannot be opened in
the app, since that site does not answer other pages.

**6. Say what it is.** Give the number of its chapters in `packages/gutenberg/test/books.test.ts`, which also checks that
no words were lost, and credit the source in `docs/CREDITS.md`. Then open it with `npm run dev:library` at
`#book=persuasion`, or by itself with `npm run dev` and `?book=persuasion`.

## A cover of its own

Describe it in `assets/covers/persuasion/cover.json` and add
`"cover": "../assets/covers/persuasion/cover.json"` to the manifest. A title and author are enough to begin with. To use
a painting, put the image beside it and add `painting`, as `assets/covers/age-of-innocence/cover.json` does. The front
panel is 1392 px wide, so the part of the image you use should be at least that wide. Record its source and licence in
`docs/CREDITS.md`, and strip its metadata.

## Notes

Any page of notes can be a book. Put a Markdown file in `notes/` and it is on the library's other shelves, under
_Notes_; its name, without the extension, is its `id`.

```md
---
title: On Keeping a Pond
author: Maud Tarrant
date: 2025-06-21
category: Essays
icon: 🪷
cover: images/water-lily-pond.webp
---

A pond is the only part of a garden that is finished on the day you dig it…
```

Only the title is needed. The others decide what the designed cover looks like. Tables, checklists, code, callouts
(`> [!NOTE]`), footnotes, equations and pictures are all set; main headings (`#`) begin chapters in a note that is long
enough. Pictures are WebP files in `notes/images/`, named relative to `notes/`.

A Notion page can be kept as it comes from the API, in `<id>.notion.json`: `{ "page": …, "blocks": [ … ] }`, with the
children of each block inside it. Title, author, date, category, icon and cover are read from the page.

`scripts/notes.ts` makes the books, when a page is asked for in development and once in a build. The text goes through
`packages/notes`, which other hosts can use directly.
