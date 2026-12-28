import type { LibraryState } from './library-source.ts';

/** What the reader is told about a data source of books, or of notes. */
export interface Messages {
  loading: string;
  unbound: string;
  forbidden: string;
  failed: string;
  empty: string;
  truncated: (count: number) => string;
}

export const bookMessages: Messages = {
  loading: 'Fetching the books…',
  unbound: 'Choose a data source for Books under Data access in this block’s settings.',
  forbidden:
    'You don’t have access to these books. Ask the owner of the page to share the data source with you.',
  failed: 'The books could not be loaded.',
  empty: 'The shelves are empty. Each page you add becomes a book.',
  truncated: (count) => `Showing the first ${count} books by title; Notion does not return more.`,
};

export const noteMessages: Messages = {
  loading: 'Fetching the notes…',
  unbound: 'Choose a data source for Notes under Data access in this block’s settings.',
  forbidden:
    'You don’t have access to these notes. Ask the owner of the page to share the data source with you.',
  failed: 'The notes could not be loaded.',
  empty: 'The cabinet is empty. Each page you add becomes a notebook.',
  truncated: (count) =>
    `Showing ${count} notes, from both ends of the alphabet; Notion does not return more.`,
};

const untagged = {
  unbound: 'For a drawer per tag, choose a data source for Tags under Data access.',
  forbidden: 'You don’t have access to the tags, so all notes are in one drawer.',
  failed: 'The tags could not be loaded, so all notes are in one drawer.',
  elsewhere: 'The notes have tags from another data source than the one chosen for Tags.',
};

export function messageFor(state: LibraryState, messages: Messages): string {
  switch (state.kind) {
    case 'failed':
      return `${messages.failed} ${state.message}`;
    case 'ready':
      if (state.books.length === 0) return messages.empty;
      if (state.untagged) return untagged[state.untagged];
      return state.truncated ? messages.truncated(state.books.length) : '';
    default:
      return messages[state.kind];
  }
}
