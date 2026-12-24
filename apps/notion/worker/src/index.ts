import { Worker } from '@notionhq/workers';
import { booksHost, booksKey, coverHosts, filesHost } from './config.ts';
import { addPageBooks } from './pages/index.ts';

const worker = new Worker();
export default worker;

addPageBooks(worker);

/**
 * Notion builds Workers from this directory alone, where the packages of the repository are out of reach.
 * So the block is built beforehand, by `npm run site`; only local development builds it from source.
 */
const source =
  process.env.TURNER_BLOCK === 'source'
    ? { type: 'project' as const, path: './block' }
    : { type: 'static' as const, path: './site' };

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
  grants: [
    { action: 'page.read', resource: `data_source:${booksKey}` },
    ...[filesHost, booksHost, ...coverHosts]
      .filter((host) => host !== '')
      .map((resource) => ({ action: 'network.fetch', resource })),
  ],
});
