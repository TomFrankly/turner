# Notion block

`apps/notion/worker` shows a Notion data source as a library, in a [custom block](https://developers.notion.com/custom-blocks/overview).
Every page is a book: notes and meeting briefs as much as novels. Custom blocks are in beta, and this describes them as
of December 2026.

It is an npm project of its own, outside the workspace, so installing, building and testing the rest of the repository
needs none of Notion's tools. The library is drawn by `LibraryExperience` of `@turner/experience`: a book leaves the
shelf and opens in the air. Where WebGL 2 is missing or fails, a plain list takes its place. Both implement
`LibraryView` (`block/src/view.ts`).

The Worker has a second block, the [filing cabinet](#the-filing-cabinet), for notes with tags. Everything below holds for
both unless it says otherwise.

The Worker with its block has been deployed, and books have been imported. What is marked † has not been tried in Notion;
it follows Notion's documentation.

## Try it locally

You need Node 22.23.4 or newer. No Notion account is involved: the rows come from `data/worker_books.json`, and
those of the cabinet are made from the notes in `packages/notes/fixtures/cabinet`. **Switch block**, at the top, goes from
one block to the other.

```sh
npm ci                       # in the root of the repository
cd apps/notion/worker
npm ci
npm run dev                  # http://localhost:5323, built from source
npm run preview              # the same, built as for a deployment, with the texts of the books
npm test
npm run typecheck
```

## Set up the data source

Only a title is required. Properties can have any name, as they are matched up in the block's settings, but their types
must be these.

| Property     | Type   | Use                                                                          |
| ------------ | ------ | ---------------------------------------------------------------------------- |
| Title        | Title  |                                                                              |
| Book         | Files  | The text and images of the page, written by the Worker. Needed to read pages |
| Author       | Text   |                                                                              |
| Year         | Number |                                                                              |
| Date         | Date   | Shown on the covers of notes                                                 |
| Pages        | Number | Thickness. Without it, the number of words decides                           |
| Category     | Select | Groups books on shelves                                                      |
| Cover        | Files  | An uploaded image. Without one, the page's own cover is used                 |
| Gutenberg ID | Number | The text of a public-domain book, for a page that has none of its own        |
| Colour       | Text   | Of the cloth: `#6b2f2a`                                                      |
| Display      | Select | `Spine` or `Cover`                                                           |

## Import books

`npm run import` writes books from this repository, or others made with `npm run ingest`, into pages of a data source.
The properties **Book**, **Author**, **Year** and **Gutenberg ID** should exist first, with the types above; only
**Gutenberg ID** is required. The connection whose token is used needs access to the data source, and the capabilities
to read, insert and update content.

```sh
cd apps/notion/worker
npm run import -- --dry-run ../../../books/*/book.json   # sizes only; no account needed
read -rs NOTION_API_TOKEN && export NOTION_API_TOKEN     # paste the token; it is not shown
npm run import -- --data-source <id> --dry-run ../../../books/*/book.json   # looks, and changes nothing
npm run import -- --data-source <id> ../../../books/*/book.json
```

- A book goes into the row with its Gutenberg ID, or into a new one. Of a row's properties only empty ones are filled
  in, and no other rows are touched.
- It can be run again at any time. Books that are there are skipped, and interrupted ones completed. A page with
  anything else on it is reported and left alone, unless `--replace` is given, which erases it first.
- `--covers 541,11` also fills in **Display**: `Cover` for the books with these Gutenberg IDs, `Spine` for the others.
- After a book.json has changed, its page counts as having other content. Import that file alone with `--replace`.
- The text is attached to the **Book** property exactly as the Worker would do it, so imported books can be read before
  the Worker has a token or a webhook. Import before subscribing the webhook, to save it needless runs, and then with
  `--fast`. Otherwise the import [keeps a pace](#imports-and-the-webhook).
- Requests run one at a time, and wait for as long as Notion asks.
- Numbered lists that start at another number than 1 start at 1, since Notion refuses to make any others.

Paragraphs are packed into as few blocks as possible, separated by blank lines: a block holds 100 pieces of text of
2,000 characters each. _Middlemarch_ is 210 blocks instead of 4,825, written in 5 requests. That matters on Notion's
free plan, where the API stops at 1,000 blocks in a workspace with several members, or 5,000 in some with one. Deleted
blocks count too. The import stops when Notion refuses more.

What Notion has no blocks for is written so that it is legible there and comes back as it was:

| In the book              | In Notion                                                                     |
| ------------------------ | ----------------------------------------------------------------------------- |
| New paragraph            | A blank line                                                                  |
| Verse                    | Lines that begin with an em space, and one more for each step of indentation  |
| Inscriptions, signatures | Lines that begin with three tabs, or six                                      |
| Breaks                   | `* * *`, or `*` for a blank line                                              |
| Chapter number and title | The two lines of a heading. Parts are a level above                           |
| Dedication, epigraph     | A heading of that name                                                        |
| Small capitals           | **Bold** for words that open a line, such as speakers in a play, or else lost |
| Letters and extracts     | Quotes, without the difference between them                                   |

Pages written by hand may use the same conventions.

## The shelves

| In the block        | Behaviour                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Size                | On a page, as wide as the block and 300 to 460 px high, on a phone 1.6 times as high as wide, or as dragged by an editor. As a full page, all of it |
| Surroundings        | A bookcase against a bare wall on a page, a panelled room as a full page. **Shelves → Around** changes it                                           |
| Theme               | Notion's dark theme is evening light, the light one afternoon light                                                                                 |
| Spines, sort, group | Under **Shelves**                                                                                                                                   |
| Open in Notion      | Shown while a book is in hand. Opens its page at the side                                                                                           |
| Scrolling           | The wheel scrolls the page until the block is clicked, and again once the pointer has left it                                                       |
| Changes to rows     | Appear at once, or when the book in hand has been put back                                                                                          |

Custom blocks have no settings of their own beyond their data sources, so these choices are made in the block and kept in
the browser's `localStorage`. The shelves, their light and their surroundings are kept for each block. The size and
style of type, the sound and the place reached in a book are the same in all Turner blocks of a browser.

Covers use the page's cover, icon and date. A cover has to be read to be painted, which a site must allow with CORS
headers. Uploaded covers work. For others, list the site in `coverHosts` in `src/config.ts`, which adds it to the
permissions to be approved; `https://images.unsplash.com` allows it. **Covers and icons from Notion's own gallery do
not**, and such a page gets a designed cover without a picture. Emoji always work.

A jacket made for one book comes with the block, as for _The Age of Innocence_. A row gets it by its **Gutenberg ID**,
drawn for the front, spine and back at the size of the book, as long as neither the **Cover** property nor the page has a
cover. Do not upload the finished front as a cover: covers are taken for pictures, and the title is printed over them. Set
**Display** to `Cover` to have the book face the room.

### Coming back

Phones end pages that take much memory, and Notion may remove a block that is scrolled out of view and load it again.
None of that is announced, so the open book is written to `localStorage` when it is taken and the place at each turn of
a page, as a place in the text rather than a page number. When the block is loaded again, it opens that book at that
place behind its title, without the movements from the shelf. A book that was put back stays on the shelf.

If a page that was in view ends without notice twice within ten minutes, a touch device gets a simpler picture for a
day: a bookcase against a bare wall, with smaller shadows. At the third time the book stays on the shelf, and opens at its
place when it is taken. If the browser takes the graphics context away, the block builds everything again in the same way
without being loaded again.

### What is fetched, and when

Compressed sizes; Notion's own compression is unknown.

| When                         | What                                                                                                                    | Size   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| At start                     | Code and styles 0.45 MB, cover typefaces 0.22 MB, wood 0.17 MB, the typeface of the interface and of most books 0.79 MB | 1.6 MB |
| As a full page               | The floor                                                                                                               | 0.1 MB |
| Once the shelves are at rest | What reading takes: its code 0.05 MB, the typesetter 0.22 MB, the sound of pages 0.23 MB                                | 0.5 MB |
| Book taken                   | Its text and pictures, hyphenation for its language up to 0.1 MB, its typeface if it is another one                     | varies |

The page itself asks for the code of the shelves, and wood and cover typefaces are fetched while Notion is still asked for
the rows. Nothing is drawn before all of it is there, so that programs are compiled once, and side by side.

The shelves are shown before the large typeface has arrived. A book taken before the third row has been fetched waits for
it in the hand. If the code cannot be fetched, the book goes back with a note, and the next book taken tries again.

The study that surrounds books elsewhere is left out of the build. The writing desk of the filing cabinet is in it.

Workers are blocked, so text is set on the block's own thread, in slices of a few milliseconds. Measured with a novel,
Workers blocked and drawing switched off, the longest single task was 21 ms, or 66 ms with the processor slowed down four
times. In the dev shell on a machine without a graphics card, pauses of 0.2 to 0.8 s come from drawing and from compiling
shaders in software. A real graphics card has not been tried.

_Bleak House_, with 350,000 words, takes about 100 MB of memory for scripts, and _The Age of Innocence_ 50 MB. Its
contents appear after 1.7 times as long, measured with drawing in software.

Nothing is drawn while the shelves are still, while an open book lies untouched, or while the block is out of view.

## The filing cabinet

A drawer for each tag, folders for ranges of the alphabet, and a spiral-bound notebook for each note. A note with several
tags is in several drawers, and one without is in the last, "Unfiled". `file()` of `@turner/library` decides this.

| Data source | Property | Type                 | Use                                                          |
| ----------- | -------- | -------------------- | ------------------------------------------------------------ |
| Notes       | Title    | Title                |                                                              |
| Notes       | Tags     | Relation to **Tags** | The drawers that a note is in                                |
| Notes       | Book     | Files                | As for books: written by the Worker, and needed to read them |
| Notes       | Edits    | Text                 | To [write](#writing-in-books), and to add notes              |
| Notes       | Date     | Date                 | Shown on the front. A new note gets the day it is made       |
| Notes       | Colour   | Text                 | Of the notebook: `#2f5a6b`                                   |
| Notes       | Cover    | Files                | An uploaded image                                            |
| Tags        | Title    | Title                | On the label of the drawer, with the icon of the page        |
| Tags        | Colour   | Text                 | `#5b7f4a`                                                    |

Type `/filing-cabinet` on a page, choose both data sources under **Data access**, and match the properties.† The block asks
for permission to read both, to change pages in them and to add some.†

The Worker serves notes as it serves books, with no change: give its connection access to the data source of notes, name
the property **Book**, and run `bindPages` for that data source too. The Worker itself does not read the tags.

Without WebGL 2, or if the cabinet cannot be drawn, the drawers are a list that can be unfolded.

### New notes and drawers

A reader can add a note to a drawer, add a drawer, and change what is on its label: the title and the icon of the tag's page.
The block does this itself with the reader's own access, through `createPage()` and `updateByKey()`, so Notion shows the reader
as the author. This has been tried in the dev shell, not in Notion.†

- A new note gets its title, its drawer as a relation, today's date by the reader's clock, and a colour if one is given. A
  property that the data source does not have or that is not matched is left out. "Unfiled" gives no relation.
- New notes are offered only if **Edits** and **Book** are matched, as the note could not be written in otherwise. A new
  drawer or label needs the tags alone.
- The icon is an emoji, and takes the place of whatever the page has: a picture, a custom emoji or one of Notion's own
  icons, which the label does not show. The block cannot take an icon away, as the SDK has nothing for that.
- A block cannot find out what its viewer may do. So everything is offered until Notion refuses it. If it says that the
  block is not allowed to, or that the viewer is not, that offer goes until the block is loaded again.
- The new row is shown as soon as Notion has made it, and until the answer to the query has it too. So are a new title and
  icon; once the answer has something else than before, that is shown.
- **The note can be written in at once**, before the Worker has seen the page. What is written goes into **Edits**, and
  waits there. The browser remembers which pages it made (`turner:made:<page>` in its storage) until their book arrives.
  Any other browser shows the note as one without a text until then.
- The Worker publishes a page with nothing on it as an empty book if the page has **Edits**. Blank pages from before that
  can be written in after another run of `bindPages`.
- If Notion does not answer within 30 seconds, it may have made the page all the same. The block says so and does not try
  again by itself, since that could make a second one.

### Relations

From the types and documentation of `@notionhq/custom-blocks` 0.10.3, and seen in the dev shell:

- A relation arrives as the IDs of the pages it leads to, without their titles or icons. Those come from the second data
  source.

From the types and documentation only:

- Changes to either data source arrive while the block is open, and the notes are filed again. The dev shell loads the
  block anew instead, so this is tested with a stand-in for the SDK only.
- `hasMore` marks a relation that was cut short. At which length is not documented, nor how to get the rest, so a note
  with very many tags may be missing from some drawers.
- A property that the viewer may not see is `restricted` and has no value.

Assumed:

- That the IDs in relations are those of the rows of **Tags**. Hyphens and capitals are ignored in the comparison.
- That a relation to a page which the viewer may not open is left out or is an ID like any other. Either way the note
  stays in its other drawers, or goes to "Unfiled".

If the tags cannot be had at all, or the relation leads to another data source, all notes are in "Unfiled", with a line
that says why.

A query returns at most 999 rows. If there are more notes, the block asks for the last 999 by title as well, so 1,998 can be
shown, with a note if some are missing. Of tags the first 999 are used.

### Import notes

`npm run import-notes` makes pages of a directory of Markdown files, and of the tags they have. Make both data sources
first, with the properties above; the importer goes by their names. **Tags** is required, and the others are left out if
they are missing. The connection needs access to both data sources, and the capabilities to read, insert and update
content.

```sh
cd apps/notion/worker
npm run import-notes -- --dry-run <directory>            # reads the files; no account needed
read -rs NOTION_API_TOKEN && export NOTION_API_TOKEN     # paste the token; it is not shown
npm run import-notes -- --notes <id> --tags <id> --dry-run <directory>   # looks, and changes nothing
npm run import-notes -- --notes <id> --tags <id> <directory>
```

The directory holds `tags.json` and any number of `.md` files, as `packages/notes/fixtures/cabinet` does:

```json
[{ "title": "Garden", "icon": "🌿", "color": "#7fa36b" }]
```

```md
---
title: 'Bean Trial: Results'
tags: [Garden]
date: 2026-08-30
icon: 🫘
---

The text of the note.
```

- Only `title` is required. Each tag must be in `tags.json`. If anything is wrong with a file, nothing is written.
- Text becomes ordinary blocks, one for each paragraph, heading and item. Nothing is packed, so mind the block limits of
  the free plan [above](#import-books).
- Links to other files become plain text. A picture must have an address on the web.
- It can be run again at any time. A note is recognised by its title and date, and a tag by its title. What is there is
  skipped, unfinished pages are completed, and only empty properties and icons are filled in. A page with anything else on
  it is reported and left alone, unless `--replace` is given, which erases it first.
- A text that was changed in the file counts as other content. A note that was given another title becomes a new page.
- A numbered list that starts at another number than 1 starts at 1, since Notion refuses to make any others.
- The text is attached to **Book** at once, so notes can be read before the Worker runs.

### Imports and the webhook

Notion lets a workspace have [60 webhook calls a minute and 600 an hour](https://developers.notion.com/workers/reference/limits),
and refuses more. An imported page causes about three: it is made, its text arrives, and its **Book** is attached. At
full speed, 200 notes take four minutes and go far beyond that. No run of the Worker fails, but Notion counts the refused
calls as errors and pauses the subscription because of a high error rate. From then on the Worker hears of no changes to
pages. What readers write still arrives if the block calls [`editsWaiting`](#the-call-to-the-worker).

- **By default both imports write at most 13 pages a minute and 133 an hour**, which leaves a third of the calls for
  everything else. They say beforehand how long that takes if all pages are to be written: over an hour for 200. Up to 13 pages go at
  once. Pages that are there already do not count, and an import can be stopped and run again.
- `--fast` does not wait. Use it before the webhook is subscribed, or while its subscription is paused. The import
  attaches every text itself, so nothing is missed by that, except what people change in the meantime.
- **To resume**, open the **Webhooks** tab of the connection in Notion's developer settings and make the subscription
  active again. If an import caused the pause, wait until it is done.
- Do not count on Notion sending later what it refused, or what happened during the pause.† Run
  [`bindPages`](#set-up-) for each data source, until the cursor is `null`: it publishes the pages whose books are out of date,
  carries out what waits in **Edits**, and leaves the others alone. If it has to publish very many, their **Book** changes
  cause a call each as well.

## Deploy

Notion builds a Worker from its own directory, where the packages of this repository are out of reach. `npm run deploy`
therefore builds the block first, bundles `@turner/notes` into `src/generated/notes.ts`, and uploads both, passing
`--no-git` because neither is committed. That option uploads what is in the directory, so keep no secrets there; the
script stops if it finds a `.env`.

`npm run notes` makes the bundle by itself. The other scripts run it first, and the tests fail if it is out of date.

```sh
npm install --global ntn
ntn login
npm run deploy -- --name turner   # the first time
npm run deploy                    # afterwards, when a name is refused
```

On a machine without a browser, use `ntn login --no-browser`, open the address it prints elsewhere, and finish with
`ntn login poll`. `ntn` keeps the ID of the Worker in `workers.json`, which Git ignores: keep it, since later deployments
need it, and do not commit it.

About 11 MB are uploaded. The texts of the books in this repository are left out, as imported pages have their own;
`BUNDLE_BOOKS=1 npm run deploy` adds them for rows that have only a Gutenberg ID, at 0.2 to 2 MB a book. Notion refuses
some types of files, MP3 among them, without listing them. The build stops if it holds a type that has not been accepted
before, and carries sounds as text in JSON files.

Both blocks are built once, from one directory, so the second adds nothing to the upload. Whether Notion then keeps the files
once or twice is unknown. The block sees by its data sources which one it is.

In Notion, type `/bookshelf` on a page, then choose the data source and match its properties under **Data access**.†

The block asks for permission to read the pages of that data source, to change them, and to fetch from Notion's file store;
the filing cabinet also to add pages. A
workspace owner has to allow the file store under **Settings → Workers → Workspace-approved domains**, and each viewer
approves the block once.†

If a new version asks for more than the last, reload the page after deploying and approve it again. Until then Notion
answers `grant_required` to what is new, and the rest goes on working.† What is matched under **Data access** stays, as long
as the keys do.

`src/config.ts` names the file store of workspaces hosted in the United States. For another region, change `filesHost`
before deploying:

| Region        | `filesHost`                                                       |
| ------------- | ----------------------------------------------------------------- |
| United States | `https://prod-files-secure.s3.us-west-2.amazonaws.com`            |
| Europe        | `https://prod-files-secure-euc1.s3.eu-central-1.amazonaws.com`    |
| Japan         | `https://prod-files-secure-apne1.s3.ap-northeast-1.amazonaws.com` |
| Korea         | `https://prod-files-secure-apne2.s3.ap-northeast-2.amazonaws.com` |

## Pages as books

A block is given the properties of a page but not its body, which takes an API token to read. A token must not reach the
block, because whoever can open the block can inspect it. Nor can a block call its Worker: tools are for agents and the
command line, and webhooks answer before their work is done.

So the text travels through the page:

1. Notion tells the Worker's webhook, `pageChanged`, that a page was created or edited.
2. The Worker reads the page's blocks with its token, a Worker secret, and turns them into a book with
   `@turner/notes`.
3. It copies the images that were uploaded to the page, and attaches them and the book to the page as files, in the
   **Book** property. The book refers to an image by the name of its file, never by an address.
4. The block receives temporary addresses for those files with the rest of the row, and fetches them.

### Set up †

1. Create an internal connection in Notion's developer settings with the capabilities to read, insert and update
   content, and none for users. Give it access to the data source of books and to nothing else.
2. Store its token. See `.env.example` for all settings.

   ```sh
   ntn workers env set NOTION_API_TOKEN=ntn_...
   ntn workers webhooks list          # prints the address of pageChanged
   ```

3. In the connection's **Webhooks** tab, subscribe that address to `page.created`, `page.content_updated` and
   `page.undeleted`. Notion sends a verification token, which the Worker writes to its log. Store it, and enter it in
   the **Webhooks** tab. For [writing in books](#writing-in-books), add `page.properties_updated`, `page.locked` and
   `page.unlocked`.

   ```sh
   ntn workers runs list
   ntn workers runs logs <run>
   ntn workers env set WEBHOOK_VERIFICATION_TOKEN=secret_...
   ```

4. Publish the pages that exist already. Repeat with the returned cursor until it is `null`.

   ```sh
   ntn workers exec bindPages -d '{"dataSource":"<data source id>","cursor":null}'
   ```

Shell history keeps what is typed on the command line; clear it after setting secrets.

### Who can read what

The Worker's token may read more than a viewer can, and a Worker has no means of knowing who is looking: the block can
state a user ID, but Notion does not sign it. This design needs no such check. **Notion hands out the file under the
viewer's own access to the page**, and the Worker answers no requests for text. What remains:

- The address of a file works for anyone who has it, for up to an hour.
- The text is a copy. It lags behind the page by a minute or two, and earlier versions may stay in Notion's storage.
- If a page is shared publicly or duplicated, its copy goes along. Text on the page that some readers may not see is
  left out: blocks synced from elsewhere, child pages and databases, the titles of mentioned pages, and the calendar
  details of meetings. The Worker does not ask Notion for the contents of such blocks. This is the `ownContentOnly`
  option of `@turner/notes`. Images in such blocks are not fetched either.
- Images are copied as they are, with any details that a camera stored in them. Whoever can open the page could already
  download the originals.
- The Worker writes to the data source, though only to the **Book** property, unless readers are to
  [write](#writing-in-books). It removes files there that it no longer
  needs, which it knows by their names: `page-<16 digits>-<number>.json` and `page-image-<32 digits>.<type>`. Other files
  are kept. As Notion replaces the whole list at once, a file that someone adds in the instant between the Worker's
  last reading of the list and its writing would be lost.

The alternatives are worse or larger:

| Instead                                             | Exposes                                                                                       |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A server of your own that signs each viewer in      | Nothing more: Notion checks each viewer. Needs hosting, an OAuth app and a sign-in per viewer |
| A server that accepts a secret key kept in each row | A row's text, to anyone who ever read its key, until the key is changed                       |
| A server with one token, limited to one data source | Every page of that data source, to anyone who finds the address                               |

### How it behaves

- A page is written only when its text or images have changed. The files' names carry fingerprints of their contents,
  since attaching a file changes the page's last-edited time and would otherwise never settle.
- Blocks are read 100 at a time, nested ones included, up to 20,000 a page. When Notion asks for a pause (it allows 180
  requests a minute on most plans), the client waits and tries again.
- File addresses expire after an hour. The block asks for a new one when it needs it.
- The main headings start chapters if they divide the page into pieces of about a printed page or more. A shorter page,
  such as a meeting brief, stays in one piece with its headings inside.
- Lists, tables, code, equations, callouts and links are kept. Video, bookmarks and attachments become a line with
  their caption, name or address.
- Images uploaded to the page are kept if they are PNG, JPEG, GIF, WebP or AVIF, up to 5 MiB and 40 megapixels each, 40
  MiB in all, and 20 in number, or fewer if the property holds many other files: the Worker stays within 25. Of other
  images, linked ones included, the caption is kept. The same goes for an image that cannot be fetched, and the block
  puts the caption in the place of an image whose file has gone.
- A run of `bindPages` starts new pages for 40 seconds, then returns a cursor. Reading a novel takes the Worker one or two
  requests, and 0.1 to 2 seconds of computing.
- To know whether an image has changed, the Worker downloads it on every run.
- Transcripts of meetings are left out; summaries and notes are kept.
- A page without any text has no book, unless it has a property **Edits**: then its book is empty, to be written in.
- Every book is hyphenated as English.

## Writing in books

A reader can write in the book of any page whose data source has a **Text** property called **Edits**. Leave it out of a
data source of published books, which are there to be read. The words go the way of the book in the other direction, since
a block may change the properties of a page, with the reader's own access, but not its body:

1. The block keeps every change in the browser at once, and shows it from there at the next opening.
2. It writes the change into **Edits**, as a line of text. Notion refuses this to readers who may not edit the page.
3. The block calls the Worker's webhook `editsWaiting` with the ID of the page, if it was built with its address. Notion
   also tells the Worker with `page.properties_updated`, which takes a minute or more, and is enough by itself.
4. The Worker changes the blocks of the page, publishes the book with a note of which changes are in it, and only then
   takes them out of **Edits**.
5. The block finds the note in the new book and forgets its copy. If the changes are neither in **Edits** nor in the
   book, someone has written over them, and the block puts them there again.

### Set up †

1. Add a property **Edits** of type Text to the data source, and hide it in its views. For another name, set
   `EDITS_PROPERTY` as in `.env.example`.
2. Subscribe the webhook to `page.properties_updated`, `page.locked` and `page.unlocked`. The connection needs the
   capabilities it has: to read, insert and update content.
3. Deploy. In the block, match **Edits** under **Data access**, and allow the block to change pages, as each viewer who
   writes has to.
4. Run `bindPages` once more. Books published before the property existed do not name the blocks they are from.

5. For saving within seconds, look up the address of `editsWaiting` with `ntn workers webhooks list` and deploy again with
   it, now and every later time: `EDITS_WEBHOOK_URL=<address> npm run deploy`. The block then asks to fetch from that host
   too, so a workspace owner has to allow it like the file store, and each viewer approves the block again.†

### The call to the Worker

- The address is in the code of the block, for everyone who can open it, and names the workspace. Do not commit it.
- So the call gives no right to anything. It holds a page's ID, and the Worker looks for itself whether **Edits** of that
  page has something in it, which only someone who may edit the page can have put there. If not, that costs two requests.
  A page out of the token's reach costs one, and a body that is no ID none.
- Someone who abuses the address can use up the runs that Notion allows a workspace: 60 webhook calls a minute and 600 an
  hour. Then Notion's own events may be held up as well. To stop it, deploy without the address and rename the webhook.
- The block calls two seconds after the last change, at most every ten seconds, and after six calls once in 30 seconds;
  at once when the reader leaves the book or the page. It cannot read the answer. Fewer than five people who write without
  a rest for an hour reach Notion's limit, as its own events count too; what is refused waits for Notion's own event.

### What becomes of the page

- A line in **Edits** is one batch: `{"turner":1,"client":…,"seq":…,"at":…,"edits":[…]}`. The edits are `BookEdit` in
  `packages/core/src/edit.ts`: the new text of a block, a new kind, a tick, a new, moved or deleted block, and changes to
  the title, code, captions and tables. They name blocks by their IDs, and carry the text that the reader started from.
  Lines of any other form stay where they are.
- **The Worker reads each block again before it changes it, and compares it with what the reader had.** If someone has
  changed it in Notion, their version stays and the reader's is put after it. A block is moved to the trash only if an
  edit names it, it still has the words that the reader saw, and nothing is left inside it.
- Only what the reader changed in a text is changed. The rest keeps its colours, mentions, links and characters, also
  where the book shows typographic quotation marks. So does text that is split off or joined to another block.
- Notion cannot change the type of a block, so a paragraph that becomes a list item is a new block, and the old one goes to
  the trash, with any comments on it. Blocks with others inside keep their type.
- Nor can it move a block. A list item that goes in or out is made again in its new place, with all that is in it, and the
  old one goes to the trash. The book offers this only for items that lose nothing by it. Not for those with a picture,
  file, table or synced block inside, a numbered list with a start of its own, or comments. The Worker looks at the
  comments again before it moves an item, and leaves it where it is if there are some, or if Notion does not show the
  Markdown that tells of them.
- The cells of a table and its rows can be changed, not its columns, and not a table with merged cells. Notion takes a
  row as a whole, so the Worker compares only the changed cells with what the reader had and writes back the others as they
  are. Of a cell or caption that was changed in Notion, the reader's version becomes a paragraph after the table or picture;
  of code, a second block of code. The last row stays.
- A row, caption or code with comments cannot be changed in the book. If a comment came after the book was published, the
  change is made and a comment on words goes; the log counts these.
- The title is that of the page. If it was changed in Notion, that one stays, and the reader's is dropped.
- A picture is moved to the trash only if it is the one that the reader saw, by the path of its file, with the caption that
  the reader saw.
- Mentions of dates and pages that a reader puts in become mentions. If Notion refuses one, such as a page that the
  connection may not see, its words are written. The book has the ID of each page that is mentioned, but not its title, as
  not everyone who reads the book may see that page.
- Not offered for editing: the titles of chapters and toggles, equations in blocks, embeds and files, quotations
  with an attribution, text of more than 8,000 characters, and text with a link preview, a link within the page, or blank
  lines inside. Neither are blocks synced from elsewhere. A locked page can only be read; edits that were on their way
  wait until it is unlocked.
- Whatever Worker runs come late, twice or in another order: batches are counted for each reader, and each is carried out
  once. Of a run that fails halfway, the next one takes up the rest.
- IDs in an edit count only if the block is on that page, as the token reaches further than the reader does.
- An edit of words takes the Worker 13 requests. Most of the time goes by in the second and a half described below and in
  requests that have to wait for each other: blocks are read only once the page is certainly this run's own, and the file
  is attached last, by the same request that takes the edits out of **Edits**. Blocks inside of others are read three at
  a time, the first twelve of a page.
- The Worker's own changes send events too. With nothing in **Edits**, such an event costs one request.

### What can go wrong

- Notion offers no lock, and two runs may be at the same page. So a run writes a line of its own into **Edits**
  (`{"turner":"claim",…}`), waits a second and a half, goes on only if the line is still there, and looks again before each
  addition. A run that finds the line of another waits; a line left by a run that was cut off lapses after 45 seconds. The
  same new paragraph could still be added twice if a request of one run is held up for longer than that second and a half.
  Nothing would be lost.
- The first run for a new page may meet the first words written in it. Publishing the empty book takes the same line, so it
  cannot take the place of a book that has those words. If the line itself is written over the edits, the block puts them
  back when it next hears of the row, or within a minute, and they are carried out once.
- So it could if a run is cut off right after an addition, and the page is changed around the new paragraph before the
  next run, which otherwise recognizes it.
- Between the Worker's last look at a block and its change lies a fraction of a second. What someone types in that block in
  Notion during it is written over, and is then only in the page's history.
- Comments on a whole block are safe. **Comments on some of its words** come off when the API writes the block's text, also
  if those words stay the same. So the Worker looks at the page's Markdown before the first change of a text, one request
  for the page, and in a block with such comments replaces only the words that differ, through the Markdown.
  - A comment on words that a reader corrects stays on the new words. One on words that are deleted goes with them.
  - The replacement is worked out and read back beforehand, and compared with the block afterwards. Where that fails, the
    text is written as a whole: the reader's words are kept, the page does not have them twice, and the comments on words
    of that block are lost. The log of the run counts such blocks. This is so where a reader adds a line break or moves a
    mention in from another block, and where Notion refuses to give or change the page as Markdown, as it may for very
    long ones.
  - They are lost as well where a block gets another type or is joined to the one before, since it is then deleted.
  - The Markdown is read with the capability to read content. If Notion leaves the comments out of it for a connection
    that may not read comments, the Worker cannot know of them: allow the connection to read comments.†
- Edits that have not reached **Edits** are in one browser only. They go out when the block is opened there again. A
  browser that keeps nothing for frames of other sites loses them; the block says so.
- How much text Notion takes from a block in one property is not documented.† The block stops at 170,000 characters,
  within the API's 100 pieces of 2,000, and sends the rest later.

## Where the text comes from

| Source                                  | Verdict                                                                                                   |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **The page itself**, through the Worker | **First choice.** Works for any page and keeps to its permissions. Needs a token and a webhook            |
| **Public-domain books in the block**    | **Second choice.** Nothing to approve or host, but each adds 0.2 to 2 MB to the deployment                |
| Public-domain books on another host     | Set `booksHost` in `src/config.ts`. The host must send CORS headers, as GitHub Pages does; needs approval |
| gutenberg.org                           | Impossible from a block: it sends no CORS headers                                                         |
| A text property                         | Works without a Worker, but loses structure and is awkward to fill in                                     |

Page text wins over a Gutenberg ID. To bundle another book, run `npm run ingest` as described in
[ADDING_A_BOOK.md](ADDING_A_BOOK.md), then deploy with `BUNDLE_BOOKS=1`. Every `books/<name>/book.json` with a Gutenberg ID is included.

## What a block can do

_Tested_ means in Chromium, in the dev shell's sandboxed frame with its production-like headers. Notion itself may
differ.

| Need                                | Result                                                                                                                                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebGL 2                             | Tested, with software rendering                                                                                                                                                                            |
| WebAssembly                         | Tested, HarfBuzz included. `eval` is blocked                                                                                                                                                               |
| Workers                             | **Blocked**, module and `blob:` alike. The constructor succeeds; an `error` event without a message follows                                                                                                |
| Own files                           | `.css` `.html` `.js` `.json` `.ttf` `.wasm` `.webp` `.woff2` accepted in a deployment. **`.mp3` is refused** ("disallowed extension"), though the dev shell serves it. `.glb` tested in the dev shell only |
| Images                              | `data:` tested. **`blob:` is blocked**, also for `fetch`. `createImageBitmap` on fetched data works                                                                                                        |
| Textures inside a `.glb`            | **Lost without an error**: three's `GLTFLoader` reads them through `blob:`. Decoding them with `createImageBitmap` instead works                                                                           |
| Notion's images as textures         | Tested with a stand-in. The real file store allows cross-origin reads                                                                                                                                      |
| Fonts from data, `OffscreenCanvas`  | Tested                                                                                                                                                                                                     |
| Sound                               | Decoding tested. Playback waits for a click, as on any page                                                                                                                                                |
| `localStorage`, IndexedDB, caches   | Tested. Notion warns that browsers may partition or refuse them. Shared by all instances of the block                                                                                                      |
| Full screen, pop-ups, downloads     | Blocked                                                                                                                                                                                                    |
| Mouse wheel                         | Scrolls the block, then the page around it. The page stops scrolling only if the block calls `preventDefault`                                                                                              |
| Keyboard                            | Reaches the block after a click in it                                                                                                                                                                      |
| `requestAnimationFrame`             | Stops while the block is scrolled out of view                                                                                                                                                              |
| Height                              | Documented: follows the content between 100 and 10,000 px, or as dragged by an editor                                                                                                                      |
| Full page                           | Documented: as a custom page or view. Tested in the dev shell                                                                                                                                              |
| Size of the bundle or of one file   | **Unknown**: no limit is documented                                                                                                                                                                        |
| Memory, mobile apps, real GPU speed | **Unknown** until deployed                                                                                                                                                                                 |

## Limits

- Notion states no limit to the number of files in a property, nor the memory and running time of a Worker. The limits
  for images above are guesses on the safe side, and images are not scaled down: that needs a native module, or much
  time and memory. 5 MiB is what Notion accepts for one file on its free plan.
- That Notion keeps an uploaded file which is sent back unchanged in an update follows its documentation, and is
  untested.
- Notion returns at most 999 rows to a query. The bookshelf shows the first 999 by title, with a note.
- Deploying is limited to 10 builds in 5 minutes and 100 a day.
- The keys in `src/index.ts` tie a block to the settings people made for it. Renaming one loses them.
- The place in a book is kept in the browser and not in Notion, so another device does not know it, and neither does a
  browser that refuses storage or empties it when closed. Whether Notion's phone apps keep it between launches is
  untested. A property would do: one for each reader, or a relation to a page for each reader and book, holding the
  words at the top of the page (the `anchor` that `memory` in `@turner/reading` keeps). It takes permission to update
  pages, which each viewer has to grant, and readers without edit access could not use it.
