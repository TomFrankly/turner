import { describe, expect, it } from 'vitest';
import { parseGutenbergHtml, type ParseOptions } from '../src/index.ts';
import { blockText, outline, sectionText } from './helpers.ts';

/** Habits of particular transcribers, each of which more than one book has. */
const parse = (body: string, { css = '', ...options }: ParseOptions & { css?: string } = {}) =>
  parseGutenbergHtml(
    `<html><head><style>${css}</style></head><body>${body}</body></html>`,
    { title: 'A Book', author: 'Ann Mary Author' },
    options,
  );
const blocksOf = (body: string, options?: Parameters<typeof parse>[1]) =>
  parse(`<h2>CHAPTER I</h2>${body}`, options).sections[0]!.blocks;
const long =
  'It went on for a long while in the same way, as such things will, until it was dark. ';

describe('headings', () => {
  it('splits a numeral on its own line from a title that begins with "I"', () => {
    const book = parse(
      ['I<br>The Old Mill', 'II<br>I Go to Town', 'III<br>and Last']
        .map((heading) => `<h2>${heading}</h2><p>So.</p>`)
        .join(''),
    );
    expect(outline(book)).toEqual([
      'chapter | I | The Old Mill',
      'chapter | II | I Go to Town',
      'chapter | III | And Last',
    ]);
  });

  it('takes a missing title from the contents, and does not print it twice', () => {
    const contents = `<table>${['I. Letters', 'II. Ann’s Diary', 'III. The End of It']
      .map((title, i) => `<tr><td><a href="#c${i}">CHAPTER ${title}</a></td></tr>`)
      .join('')}</table>`;
    const book = parse(
      `<h2>Contents</h2>${contents}
       <h2><a id="c0"></a>CHAPTER I</h2><p>Dear Ann.</p>
       <h2><a id="c1"></a>CHAPTER II</h2><p align="center"><i>Ann’s Diary.</i></p><p>Rain.</p>
       <h2><a id="c2"></a>CHAPTER III</h2><h3>The End of It</h3><p>Sun.</p>`,
    );
    expect(outline(book)).toEqual([
      'chapter | I | Letters',
      'chapter | II | Ann’s Diary',
      'chapter | III | The End of It',
    ]);
    expect(sectionText(book.sections[1]!)).toBe('Rain.');
  });

  it('joins a number to a title set larger than it', () => {
    const book = parse(
      '<h4>CHAPTER I</h4><h3>In Town</h3><p>So.</p><h4>CHAPTER II</h4><h3>Away</h3><p>So.</p>',
    );
    expect(outline(book)).toEqual(['chapter | I | In Town', 'chapter | II | Away']);
  });
});

describe('what comes before the first chapter', () => {
  const contents = `<h2>Contents</h2><ol>${[1, 2, 3]
    .map((n) => `<li><a href="#c${n}">Chapter ${n}</a></li>`)
    .join('')}</ol>`;
  const chapter = '<h2>CHAPTER I</h2><p>So.</p>';

  it('finds a dedication and an epigraph after the contents', () => {
    const book = parse(
      `<h1>A Book</h1>${contents}
       <p align="center">Once more<br>to<br>Tom</p><p align="center">Once again<br>to<br>Tom</p>
       <blockquote class="verse"><p><span>Wear it, if it please her;</span><br>
       <span class="i1">Wear it well.</span></p><p><cite>Tom Nobody</cite></p></blockquote>${chapter}`,
    );
    expect(outline(book)).toEqual(['dedication', 'epigraph', 'chapter | I']);
    expect(book.sections[1]!.blocks.map(({ type }) => type)).toEqual(['verse', 'attribution']);
  });

  it('knows a letter, and a heading, that dedicate the book', () => {
    const letter = parse(
      `<h1>A Book</h1><h2>Another Tale</h2><h2>By A. Author</h2>
       <p class="letter">My dear Tom,<br><br>This is yours.</p><p align="right">A. A.</p>
       <p class="letter">Elm House,<br>Sedge.</p>${chapter}`,
    );
    expect(outline(letter)).toEqual(['dedication', 'chapter | I']);
    expect(sectionText(letter.sections[0]!).replaceAll('\u00a0', ' ')).toBe(
      'My dear Tom,\nThis is yours.\nA. A.\nElm House,\nSedge.',
    );
    const heading = parse(`<h1>A Book</h1><h4>To my dear Tom,<br>always</h4>${contents}${chapter}`);
    expect(outline(heading)).toEqual(['dedication', 'chapter | I']);
  });

  it('knows the title page of a book that is to have another title', () => {
    const html = `<html><head><meta name="dc.title" content="Ponds, and On Rain"></head><body>
      <h1>PONDS</h1><h2>and ON RAIN</h2><p>"${long}${long}"</p>${chapter}</body></html>`;
    expect(outline(parseGutenbergHtml(html, { title: 'Ponds' }))).toEqual([
      'epigraph',
      'chapter | I',
    ]);
  });
});

describe('epigraphs of chapters', () => {
  it('parts them from their authors', () => {
    const [quote, credit, text] = blocksOf('<p>“Rain is wet.”—NOBODY.</p><p>So it was.</p>');
    expect(quote).toMatchObject({ type: 'quote', blocks: [{ type: 'paragraph' }] });
    expect(credit).toEqual({ type: 'attribution', inlines: [{ text: '—NOBODY.' }] });
    expect(text).toMatchObject({ type: 'paragraph' });
  });

  it('leaves a first sentence with a dash in it', () => {
    const blocks = blocksOf('<p>He was gone.—So she told us.</p><p>So it was.</p>');
    expect(blocks.map(({ type }) => type)).toEqual(['paragraph', 'paragraph']);
  });

  it('keeps a row of points in a poem', () => {
    const lines = ['Rain,', '. . . . . .', 'And rain again', '—NOBODY.'];
    const [verse, credit] = blocksOf(`<p class="poem">${lines.join('<br>')}</p><p>So.</p>`);
    expect(verse && blockText(verse)).toBe('Rain,\n. . . . . .\nAnd rain again');
    expect(credit?.type).toBe('attribution');
  });
});

describe('paragraphs', () => {
  it('begins one after two line breaks, or one before an indent', () => {
    const indent = '&nbsp; &nbsp; ';
    const blocks = blocksOf(
      `<p>${long}<br><br>${long}<br>${indent}${long.repeat(2)}<br>${long}</p>`,
    );
    expect(blocks).toHaveLength(3);
  });

  it('restores the quotation mark that a pictured initial took with it', () => {
    const picture = '<span class="drop"><img alt="" src="n.jpg"></span>';
    const [first, second] = blocksOf(`<p>${picture}No,” said Tom. “I will not.”</p><p>Oh.”</p>`);
    expect(blockText(first!)).toBe('“No,” said Tom. “I will not.”');
    expect(blockText(second!)).toBe('Oh.”');
  });

  it('sees a break in rows of points', () => {
    const row = '. . . . .';
    expect(blocksOf(`<p>So.</p><p>${row}<br>${row}</p><p>Then.</p>`)[1]).toEqual({
      type: 'break',
      ornament: '* * *',
    });
  });

  it('asks the book’s own style sheet what <b> looks like', () => {
    const css = 'b { font-variant: small-caps; font-weight: normal }';
    expect(blocksOf('<p>The word <b>rain</b></p>', { css })[0]).toMatchObject({
      inlines: [{ text: 'The word ' }, { text: 'rain', styles: ['smallcaps'] }],
    });
  });

  it('keeps small capitals over several words', () => {
    const [paragraph] = blocksOf(
      '<p>R<small>AIN ON THE</small> H<small>ILLS</small>.—It fell.</p>',
    );
    expect(blockText(paragraph!)).toBe('Rain on the Hills.—It fell.');
  });
});

describe('tables', () => {
  const cells = (block: ReturnType<typeof blocksOf>[number]) =>
    block.type === 'table' &&
    block.rows.map((row) => row.map((cell) => cell.map(({ text }) => text).join('')));

  it('keeps rows and columns', () => {
    const [table] = blocksOf(
      '<table><tr><td>Rise</td><td>6.00</td></tr><tr><td>Work</td><td>8.30</td></tr></table><p>So.</p>',
    );
    expect(cells(table!)).toEqual([
      ['Rise', '6.00'],
      ['Work', '8.30'],
    ]);
  });

  it('reads accounts that are set with spaces and leaders', () => {
    const [table] = blocksOf(`<pre>
    Nine sacks of rye sold,. $16.94
    Nails,.................   3.90  That was
                                     dear.
    Two old doors
       with hinges,........   2.43½
                             ————
        In all,............ $ 23.27½
</pre><p>So.</p>`);
    expect(cells(table!)).toEqual([
      ['Nine sacks of rye sold', '$16.94', ''],
      ['Nails', '3.90', 'That was dear.'],
      ['Two old doors with hinges', '2.43½', ''],
      ['In all', '$23.27½', ''],
    ]);
  });

  it('is not misled by a table that only centres a couplet', () => {
    const [verse] = blocksOf('<table><tr><td>Rain, rain,<br>Go to Spain.</td></tr></table>');
    expect(verse).toMatchObject({ type: 'verse', lines: [{}, {}] });
  });
});

it('turns capitals into italics where a source has no others', () => {
  const text =
    'I saw Ann and Tom there. “YOU saw ANN, and I DO mind,” he said. The sign read TOM’S BOATS. OH, LA RUE!';
  const [paragraph] = blocksOf(`<p>${text}</p>`, {
    capitalsForItalics: { keep: ['TOM’S BOATS'], names: ['Rue'] },
  });
  const inlines = paragraph?.type === 'paragraph' ? paragraph.inlines : [];
  expect(blockText(paragraph!)).toBe(
    'I saw Ann and Tom there. “You saw Ann, and I do mind,” he said. The sign read TOM’S BOATS. Oh, la Rue!',
  );
  expect(inlines.filter(({ styles }) => styles).map((run) => run.text)).toEqual([
    'You',
    'Ann',
    'I do',
    'Oh, la Rue',
  ]);
});

it('drops a note about the edition without the author’s note beside it', () => {
  const [, quote] = blocksOf(
    '<p>So.</p><blockquote><p>*In this Project Gutenberg edition, see below.</p><p>**It was in May.</p></blockquote>',
  );
  expect(quote && blockText(quote)).toBe('**It was in May.');
});
