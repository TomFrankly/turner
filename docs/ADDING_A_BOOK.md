# Adding a book

A book is data: a text, a cover, and a manifest that points to both. This example adds _Frankenstein_, number 84 at
Project Gutenberg.

**1. Import the text.** This fetches the book once, keeps the source, and writes `books/frankenstein/book.json`.
`--verbose` also lists anything that was left out.

```sh
npm run ingest -- 84 --out books/frankenstein --verbose
```

Check the printed outline. To correct metadata or drop a section, add an `overrides.json` beside the source
(`meta`, `dropSections`, `sectionKinds`; see `BookOverrides` in `packages/gutenberg`) and run the command again.

**2. Describe the cover** in `assets/covers/frankenstein/cover.json`. A title and author are enough: the jacket gets a
pattern and a colour of its own.

```json
{ "title": "Frankenstein", "author": "Mary Shelley" }
```

To use a painting, put the image beside it and add `painting`, as `assets/covers/age-of-innocence/cover.json` does. The
front panel is 1392 px wide, so the part of the image you use should be at least that wide. Record its source and licence
in `docs/CREDITS.md`, and strip its metadata.

**3. Add a manifest**, `apps/reader/public/library/frankenstein.json`:

```json
{
  "id": "frankenstein",
  "title": "Frankenstein",
  "author": "Mary Shelley",
  "book": "../books/frankenstein/book.json",
  "cover": "../assets/covers/frankenstein/cover.json"
}
```

**4. Open it** with `npm run dev` and `?book=frankenstein`.

Optional manifest fields are `style`, which overrides the typesetter's defaults, and `pages`, the finished page count,
which lets the closed book appear at its true thickness before the text has been set.

`npx tsx packages/typeset/scripts/report.ts books/frankenstein/book.json` prints statistics on the setting: loose lines,
hyphenation, widows and orphans.
