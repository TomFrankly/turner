/** Read by both the Worker's declaration and the block, which must agree. */

/** Keys of the data sources. Renaming one breaks the mappings people have made in Notion. */
export const booksKey = 'books';
export const notesKey = 'notes';
export const tagsKey = 'tags';

/**
 * Where Notion keeps uploaded files, which is where the text of a page is fetched from. This is the store for workspaces
 * hosted in the United States; the others are listed in `docs/NOTION.md`. Leave empty to do without pages as books.
 */
export const filesHost: string = 'https://prod-files-secure.s3.us-west-2.amazonaws.com';

/**
 * Other HTTPS origins that page covers may be fetched from. Each needs the approval of a workspace owner and must allow
 * cross-origin requests, as `https://images.unsplash.com` does. Pages with covers from elsewhere get a designed one.
 */
export const coverHosts: readonly string[] = [];

/**
 * An HTTPS origin that serves books prepared with `npm run ingest`, as `/gutenberg/<id>/book.json`, for the Gutenberg IDs
 * that are not bundled with the block. It must allow cross-origin requests. Leave empty to offer the bundled books only.
 */
export const booksHost: string = '';
