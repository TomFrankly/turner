import { afterEach, describe, expect, it, vi } from 'vitest';
import file from '../../../books/library.json';
import {
  authorSurname,
  fromRows,
  guessMapping,
  jsonSource,
  parseCsv,
  parseLibrary,
  readRows,
  rowsSource,
  sortTitle,
  sqliteSource,
  type ColumnMapping,
} from '../src/index.ts';

afterEach(() => vi.unstubAllGlobals());

describe('names', () => {
  it.each([
    ['Edith Wharton', 'Wharton'],
    ['Wharton, Edith', 'Wharton'],
    ['Austen, Jane, 1775-1817', 'Austen'],
    ['Homer', 'Homer'],
    ['Vincent van Gogh', 'Gogh'],
    ['Ursula K. Le Guin', 'Le Guin'],
    ['Daphne du Maurier', 'du Maurier'],
    ['Walter de la Mare', 'de la Mare'],
    ['Mark Van Doren', 'Van Doren'],
    ['Kurt Vonnegut, Jr.', 'Vonnegut'],
    ['Miguel de Cervantes', 'Cervantes'],
    ['García Márquez, Gabriel', 'García Márquez'],
    ['Karl Marx, Friedrich Engels', 'Marx'],
    ['Karl Marx and Friedrich Engels', 'Marx'],
    ['', ''],
  ])('files %s under %s', (author, surname) => expect(authorSurname(author)).toBe(surname));

  it('ignores leading articles, in the language of the title', () => {
    expect(sortTitle('The Time Machine')).toBe('Time Machine');
    expect(sortTitle('“A Tale of Two Cities”')).toBe('Tale of Two Cities”');
    expect(sortTitle('Les Misérables', 'fr')).toBe('Misérables');
    expect(sortTitle('L’Assommoir', 'fr-FR')).toBe('Assommoir');
    expect(sortTitle('Die Hard')).toBe('Die Hard');
    expect(sortTitle('The')).toBe('The');
  });
});

describe('rows', () => {
  it('reads values however a table has them', () => {
    const [book] = fromRows(
      [
        {
          t: '  Moby-Dick ',
          a: 'Herman Melville',
          y: 'c. 1851',
          p: '1,225 pp.',
          w: 212000n,
          c: null,
          col: 'Navy',
          face: 1,
          h: '8.5 in',
          wd: '140 mm',
          g: 'https://www.gutenberg.org/ebooks/2701',
          img: 'javascript:alert(1)',
        },
      ],
      {
        title: 't',
        author: 'a',
        year: 'y',
        pageCount: 'p',
        wordCount: 'w',
        category: 'c',
        color: 'col',
        display: 'face',
        height: 'h',
        width: 'wd',
        gutenbergId: 'g',
        coverUrl: 'img',
      },
    );
    expect(book).toEqual({
      id: 'moby dick|melville',
      title: 'Moby-Dick',
      author: 'Herman Melville',
      year: 1851,
      pageCount: 1225,
      wordCount: 212000,
      color: 'navy',
      display: 'cover',
      size: { height: expect.closeTo(21.59, 5), width: 14 },
      text: { kind: 'gutenberg', id: '2701' },
    });
  });

  it.each([
    [1813, 1813],
    ['1920-10-25', 1920],
    ['October 25, 1920', 1920],
    ['8th century BC', -750],
    ['380 BCE', -380],
    ['-700', -700],
    [new Date('1922-02-02'), 1922],
    ['unknown', undefined],
    [0, undefined],
  ])('reads the year in %s', (value, year) => {
    expect(fromRows([{ t: 'x', y: value }], { title: 't', year: 'y' })[0]!.year).toBe(year);
  });

  it('leaves out what is not a book and says why', () => {
    const throws = {
      get t(): string {
        throw new Error('Unreadable');
      },
    };
    const rows = [
      { id: 1, t: 'One' },
      { id: 2, t: ' ' },
      null,
      { id: 1, t: 'Two' },
      throws,
      { id: 3, t: 'Three' },
    ];
    const { books, skipped } = readRows(rows as object[], { title: 't' });
    expect(books.map((b) => b.title)).toEqual(['One', 'Three']);
    expect(skipped).toEqual([
      { index: 1, reason: 'No title' },
      { index: 2, reason: 'Not a record' },
      { index: 3, reason: 'The id “1” is already taken' },
      { index: 4, reason: 'Unreadable' },
    ]);
  });

  it('keeps second copies apart when rows have no ids', () => {
    const books = fromRows([{ t: 'Emma' }, { t: 'Emma' }, { t: 'Emma' }], { title: 't' });
    expect(new Set(books.map((b) => b.id)).size).toBe(3);
  });
});

describe('Notion', () => {
  const mapping: ColumnMapping = {
    title: 'name',
    author: 'author',
    year: 'published',
    pageCount: 'pages',
    category: 'genre',
    coverUrl: 'cover',
    display: 'featured',
    language: 'language',
    gutenbergId: 'gutenberg',
  };
  const expected = {
    title: 'The Age of Innocence',
    author: 'Edith Wharton',
    year: 1920,
    pageCount: 362,
    category: 'Fiction, Classics',
    coverUrl: 'https://example.com/cover.jpg',
    display: 'cover',
    text: { kind: 'gutenberg', id: '541' },
  };

  it('reads the rows of a custom block query', () => {
    const properties: Record<string, unknown> = {
      name: {
        id: 'title',
        type: 'title',
        title: [{ plainText: 'The Age ' }, { plainText: 'of Innocence' }],
      },
      author: { id: 'a', type: 'rich_text', richText: [{ plainText: 'Edith Wharton' }] },
      published: { id: 'b', type: 'date', date: { start: '1920-10-25', end: null } },
      pages: { id: 'c', type: 'number', number: 362 },
      genre: {
        id: 'd',
        type: 'multi_select',
        multiSelect: [{ name: 'Fiction' }, { name: 'Classics' }],
      },
      cover: {
        id: 'e',
        type: 'files',
        files: [
          { type: 'unavailable', name: 'lost.jpg' },
          { type: 'file', name: 'cover.jpg', file: { url: 'https://example.com/cover.jpg' } },
        ],
      },
      featured: { id: 'f', type: 'checkbox', checkbox: true },
      language: { id: 'g', type: 'select', restricted: true, select: null },
      gutenberg: { id: 'h', type: 'formula', formula: '541' },
    };
    const row = {
      page: {
        target: { type: 'data_source_descendant', pageId: 'page-1', dataSourceKey: 'books' },
      },
      data: {
        object: 'page',
        url: 'https://example.com/page-1',
        cover: null,
        inTrash: false,
        getPropertyByKey: (key: string) => properties[key] ?? null,
        getPropertyById: () => null,
      },
    };
    const trashed = { ...row, data: { ...row.data, inTrash: true } };
    const { books, skipped } = readRows([row, trashed], mapping);
    expect(books).toEqual([{ ...expected, id: 'page-1', url: 'https://example.com/page-1' }]);
    expect(skipped).toEqual([{ index: 1, reason: 'In the trash' }]);
  });

  it('reads the pages of the REST API', () => {
    const text = (content: string) => [{ type: 'text', text: { content }, plain_text: content }];
    const page = {
      object: 'page',
      id: 'page-1',
      url: 'https://example.com/page-1',
      cover: { type: 'external', external: { url: 'https://example.com/cover.jpg' } },
      properties: {
        name: { id: 'title', type: 'title', title: text('The Age of Innocence') },
        author: { id: 'a', type: 'rich_text', rich_text: text('Edith Wharton') },
        published: { id: 'b', type: 'number', number: 1920 },
        pages: { id: 'c', type: 'formula', formula: { type: 'number', number: 362 } },
        genre: {
          id: 'd',
          type: 'multi_select',
          multi_select: [{ name: 'Fiction' }, { name: 'Classics' }],
        },
        featured: { id: 'f', type: 'select', select: { name: 'Face out' } },
        gutenberg: { id: 'h', type: 'url', url: 'https://www.gutenberg.org/ebooks/541' },
      },
    };
    expect(fromRows([page], mapping)).toEqual([
      { ...expected, id: 'page-1', url: 'https://example.com/page-1' },
    ]);
  });
});

describe('days and icons', () => {
  const mapping: ColumnMapping = { title: 'title', date: 'date', icon: 'icon' };
  const read = (row: object) => fromRows([{ title: 'A note', ...row }], mapping)[0]!;

  it.each<[unknown, string | undefined]>([
    ['2024-03-05', '2024-03-05'],
    ['2024-03-05T09:30:00.000+01:00', '2024-03-05T09:30:00.000+01:00'],
    [{ type: 'date', date: { start: '2024-03-05', end: null } }, '2024-03-05'],
    [new Date('2024-03-05T00:00:00Z'), '2024-03-05'],
    ['3/4/2024', undefined],
    ['2024-19-45', undefined],
    [undefined, undefined],
  ])('reads the day in %j', (date, expected) => expect(read({ date }).date).toBe(expected));

  it.each<[unknown, object | undefined]>([
    ['🧭', { emoji: '🧭' }],
    ['🏴‍☠️', { emoji: '🏴‍☠️' }],
    ['https://example.com/icon.png', { url: 'https://example.com/icon.png' }],
    ['7', undefined],
    ['compass', undefined],
  ])('reads the icon in %j', (icon, expected) => expect(read({ icon }).icon).toEqual(expected));

  it.each<[object, object | undefined]>([
    [{ type: 'emoji', emoji: '🧭' }, { emoji: '🧭' }],
    [
      { type: 'custom_emoji', customEmoji: { name: 'a', url: 'https://example.com/a.png' } },
      { url: 'https://example.com/a.png' },
    ],
    [
      { type: 'file', file: { url: 'https://example.com/b.png' } },
      { url: 'https://example.com/b.png' },
    ],
    [{ type: 'custom_emoji', custom_emoji: { name: 'no.picture' } }, undefined],
  ])('takes the icon of a page %j', (icon, expected) => {
    const properties = { title: { type: 'rich_text', rich_text: [{ plain_text: 'A note' }] } };
    const [book] = fromRows([{ object: 'page', id: 'p', icon, properties }], mapping);
    expect(book!.icon).toEqual(expected);
  });
});

describe('guessMapping', () => {
  it.each<[string[], Partial<ColumnMapping>]>([
    [
      ['id', 'title', 'author', 'year', 'page_count', 'cover_url', 'category'],
      {
        id: 'id',
        title: 'title',
        author: 'author',
        year: 'year',
        pageCount: 'page_count',
        coverUrl: 'cover_url',
        category: 'category',
      },
    ],
    [
      [
        'Book Id',
        'Title',
        'Author',
        'Number of Pages',
        'Year Published',
        'Original Publication Year',
      ],
      {
        id: 'Book Id',
        title: 'Title',
        author: 'Author',
        pageCount: 'Number of Pages',
        year: 'Year Published',
      },
    ],
    [
      ['Name', 'Written by', 'Genre', 'Cover colour', 'Gutenberg ID', 'Pages'],
      {
        title: 'Name',
        author: 'Written by',
        category: 'Genre',
        gutenbergId: 'Gutenberg ID',
        pageCount: 'Pages',
      },
    ],
  ])('understands %j', (columns, expected) => {
    expect(guessMapping(columns)).toMatchObject(expected);
  });

  it('takes a column named only Date for the day, and leaves other dates alone', () => {
    expect(guessMapping(['Title', 'Date', 'Icon'])).toMatchObject({ date: 'Date', icon: 'Icon' });
    expect(guessMapping(['Title', 'Date Added', 'Date Read'])).toEqual({ title: 'Title' });
  });

  it('gives no column two meanings, and needs a title', () => {
    const mapping = guessMapping(['Name', 'Author', 'Cover', 'Cover colour'])!;
    const used = Object.values(mapping);
    expect(new Set(used).size).toBe(used.length);
    expect(guessMapping(['price', 'quantity'])).toBeUndefined();
    expect(guessMapping(['Werk', 'Author'], 'Werk')).toEqual({ title: 'Werk', author: 'Author' });
  });
});

describe('sources', () => {
  it('reads CSV with quotes, line breaks and other separators', async () => {
    const csv =
      '\uFEFFTitle,Author,Pages\r\n"Emma, ""a novel""","Austen, Jane",474\r\n"Two\nlines",,\r\n';
    const books = await rowsSource(() => parseCsv(csv)).load();
    expect(books.map(({ title, author, pageCount }) => [title, author, pageCount])).toEqual([
      ['Emma, "a novel"', 'Austen, Jane', 474],
      ['Two lines', '', undefined],
    ]);
    expect(parseCsv('a;b\n1,5;2')).toEqual([{ a: '1,5', b: '2' }]);
  });

  it('reads SQLite through sql.js and through drivers that return objects', async () => {
    const query = vi.fn(() => [{ columns: ['id', 'title', 'pages'], values: [[7, 'Emma', 474]] }]);
    const expected = [{ id: '7', title: 'Emma', author: '', pageCount: 474 }];
    expect(await sqliteSource({ query, table: 'my "books"' }).load()).toEqual(expected);
    expect(query).toHaveBeenCalledWith('SELECT * FROM "my ""books"""');
    const rows = async () => [{ id: 7, title: 'Emma', pages: 474 }];
    expect(await sqliteSource({ query: rows, sql: 'SELECT 1' }).load()).toEqual(expected);
  });

  it('resolves addresses in a JSON library against the file', async () => {
    const body = {
      books: [
        {
          id: 'a',
          title: 'A',
          author: 'B',
          coverUrl: 'covers/a.jpg',
          text: { kind: 'manifest', url: '../a.json' },
        },
        5,
      ],
    };
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      url: 'https://example.com/books/library.json',
      json: async () => body,
    }));
    const onSkipped = vi.fn();
    const [book] = await jsonSource('library.json', { onSkipped }).load();
    expect(book).toMatchObject({
      coverUrl: 'https://example.com/books/covers/a.jpg',
      text: { kind: 'manifest', url: 'https://example.com/a.json' },
    });
    expect(onSkipped).toHaveBeenCalledWith([{ index: 1, reason: 'Not a record' }]);
  });

  it('reads the sample library whole and unchanged', () => {
    const { books, skipped } = parseLibrary(file);
    expect(skipped).toEqual([]);
    expect(books).toEqual(file.books);
  });
});
