import { Worker } from '@notionhq/workers';
import { booksHost, booksKey, coverHosts, filesHost, notesKey, tagsKey } from './config.ts';
import { editsWebhook } from './generated/address.ts';
import { addPageBooks } from './pages/index.ts';

const worker = new Worker();
export default worker;

addPageBooks(worker);

/**
 * Notion builds Workers from this directory alone, where the packages of the repository are out of reach.
 * So the block is built beforehand, by `npm run site`; only local development builds it from source. Both blocks are the
 * same build, which `block/src/main.ts` tells apart by their data sources.
 */
const source =
  process.env.TURNER_BLOCK === 'source'
    ? { type: 'project' as const, path: './block' }
    : { type: 'static' as const, path: './site' };

/** @param open those to which the block can add pages */
const grants = (dataSources: string[], hosts: string[], open: string[] = []) => [
  ...dataSources.map((key) => ({ action: 'page.update', resource: `data_source:${key}` })),
  ...open.map((key) => ({ action: 'page.insert', resource: `data_source:${key}` })),
  ...dataSources.map((key) => ({ action: 'page.read', resource: `data_source:${key}` })),
  ...[...hosts, editsWebhook && new URL(editsWebhook).origin]
    .filter((host) => host !== '')
    .map((resource) => ({ action: 'network.fetch', resource })),
];

/** Without it books can only be read. */
const edits = {
  name: 'Edits',
  type: 'rich_text' as const,
  description:
    'Leave it to the block, which puts here what readers write, until the Worker has brought it to the page.',
};

worker.customBlock('library', {
  ...source,
  name: 'Bookshelf',
  description: 'Shows each page of a data source as a book.',
  icon: { type: 'emoji', emoji: '📚' },
  slashCommand: 'bookshelf',
  version: 1,
  dataSources: {
    [booksKey]: {
      name: 'Books',
      description: 'One page per book. Only the title is needed.',
      properties: {
        title: { name: 'Title', type: 'title' },
        author: { name: 'Author', type: 'rich_text' },
        year: { name: 'Year', type: 'number', description: 'Year of first publication.' },
        date: {
          name: 'Date',
          type: 'date',
          description: 'The day that a note is about. Shown on its cover.',
        },
        pages: { name: 'Pages', type: 'number', description: 'Sets the thickness of the book.' },
        category: { name: 'Category', type: 'select', description: 'Groups books on shelves.' },
        cover: {
          name: 'Cover',
          type: 'files',
          description:
            "An uploaded image. Without one, the page's cover is used, or a jacket is made.",
        },
        book: {
          name: 'Book',
          type: 'files',
          description: 'Leave it to the Worker, which keeps the text of the page here.',
        },
        edits,
        gutenberg: {
          name: 'Gutenberg ID',
          type: 'number',
          description:
            'The number in a gutenberg.org/ebooks address, for a page without text of its own.',
        },
        colour: {
          name: 'Colour',
          type: 'rich_text',
          description: 'Of the cloth, as in CSS: #6b2f2a.',
        },
        display: { name: 'Display', type: 'select', description: 'Spine or Cover.' },
      },
    },
  },
  grants: grants([booksKey], [filesHost, booksHost, ...coverHosts]),
});

worker.customBlock('cabinet', {
  ...source,
  name: 'Filing cabinet',
  description: 'Shows each page of a data source as a notebook, in a drawer for each of its tags.',
  icon: { type: 'emoji', emoji: '🗄️' },
  slashCommand: 'filing-cabinet',
  version: 1,
  dataSources: {
    [notesKey]: {
      name: 'Notes',
      description: 'One page per note.',
      properties: {
        title: { name: 'Title', type: 'title' },
        tags: {
          name: 'Tags',
          type: 'relation',
          description: 'To the pages of Tags. A note is in the drawer of each of its tags.',
        },
        date: { name: 'Date', type: 'date', description: 'Shown on the front of the notebook.' },
        colour: {
          name: 'Colour',
          type: 'rich_text',
          description: 'Of the notebook, as in CSS: #2f5a6b.',
        },
        cover: {
          name: 'Cover',
          type: 'files',
          description: "An uploaded image. Without one, the page's cover is used, if any.",
        },
        book: {
          name: 'Book',
          type: 'files',
          description: 'Leave it to the Worker, which keeps the text of the page here.',
        },
        edits,
      },
    },
    [tagsKey]: {
      name: 'Tags',
      description: 'One page per drawer. Its icon is on the label.',
      properties: {
        title: { name: 'Title', type: 'title' },
        colour: { name: 'Colour', type: 'rich_text', description: 'As in CSS: #5b7f4a.' },
      },
    },
  },
  grants: grants([notesKey, tagsKey], [filesHost, ...coverHosts], [notesKey, tagsKey]),
});
