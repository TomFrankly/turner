import { describe, expect, it } from 'vitest';
import { parseGutenbergHtml } from '../src/index.ts';
import { blockText, fixture, outline, sectionText } from './helpers.ts';

const parse = (body: string, css = '') =>
  parseGutenbergHtml(`<html><head><style>${css}</style></head><body>${body}</body></html>`, {
    title: 'A Book',
    author: 'Ann Author',
  });
const blocksOf = (body: string, css?: string) =>
  parse(`<h2>CHAPTER I</h2>${body}`, css).sections[0]!.blocks;

describe('excerpts of real books', () => {
  it('Pride and Prejudice: illustrated edition with drop caps and page numbers', () => {
    const book = parseGutenbergHtml(fixture('pride-and-prejudice'));
    expect(book.meta.author).toBe('Jane Austen');
    expect(outline(book)).toEqual(['I', 'II', 'VII', 'XXVII'].map((n) => `chapter | ${n}`));
    const [first, second, seventh] = book.sections;
    expect(sectionText(first!)).toMatch(/^It is a truth universally acknowledged/);
    expect(sectionText(second!)).toMatch(/^Mr\.\u00a0Bennet was among/);
    const all = book.sections.map(sectionText).join('\n');
    expect(all).not.toMatch(/\{\d+\}|George Allen|He came down to see the place/);
    const letter = seventh!.blocks.find((block) => block.type === 'quote');
    expect(letter).toMatchObject({ variant: 'letter' });
    expect(letter?.type === 'quote' && letter.blocks.at(-1)).toMatchObject({
      type: 'attribution',
      inlines: [{ text: '“' }, { text: 'Caroline Bingley', styles: ['smallcaps'] }, { text: '.”' }],
    });
  });

  it('Moby Dick: front matter, transcriber’s note, verse in <pre>, a table', () => {
    const book = parseGutenbergHtml(fixture('moby-dick'));
    expect(book.meta).toMatchObject({ title: 'Moby Dick', subtitle: 'Or, The Whale' });
    expect(outline(book)).toEqual([
      'preface | Etymology',
      'preface | Extracts. (Supplied by a Sub-Sub-Librarian)',
      'chapter | 1 | Loomings',
    ]);
    expect(book.sections.map(sectionText).join('\n')).not.toMatch(/etext|Virginia Tech/i);
    const [verse, source] = book.sections[1]!.blocks;
    expect(verse?.type === 'verse' && verse.lines).toHaveLength(5);
    expect(source).toMatchObject({
      type: 'attribution',
      inlines: [{ text: '—' }, { text: 'The Fairie Queen', styles: ['italic'] }, { text: '.' }],
    });
    expect(sectionText(book.sections[2]!)).toMatch(/^Call me Ishmael\./);
  });

  it('Alice: titled chapters, stanzas with indents, ornaments', () => {
    const book = parseGutenbergHtml(fixture('alice'));
    expect(outline(book)).toEqual([
      'chapter | I | Down the Rabbit-Hole',
      'chapter | II | The Pool of Tears',
    ]);
    expect(book.sections[0]!.blocks).toContainEqual({ type: 'break', ornament: '* * *' });
    const verses = book.sections[1]!.blocks.filter((block) => block.type === 'verse');
    const [address, first, second] = verses;
    expect(address?.lines).toHaveLength(4);
    expect(first?.lines.map((line) => line.indent)).toEqual([0, 2, 0, 2]);
    expect(second && blockText(second)).toMatch(/^“How cheerfully he seems to grin,/);
  });

  it('Dracula: dedication, author’s statement, letters, publisher’s advertisements', () => {
    const book = parseGutenbergHtml(fixture('dracula'));
    expect(book.meta.title).toBe('Dracula');
    expect(outline(book)).toEqual([
      'dedication',
      'preface',
      'chapter | I | Jonathan Harker’s Journal',
      'chapter | V | Letters—Lucy and Mina',
    ]);
    expect(sectionText(book.sections[1]!)).toMatch(/^How these papers have been placed/);
    const chapter = book.sections[3]!;
    expect(chapter.blocks.map((block) => block.type)).toEqual([
      'quote',
      'attribution',
      'paragraph',
      'paragraph',
      'verse',
    ]);
    const verse = chapter.blocks.at(-1)!;
    expect(verse.type === 'verse' && verse.lines.map((line) => line.indent)).toEqual([0, 2]);
  });

  it('Frankenstein: letters before chapters', () => {
    const book = parseGutenbergHtml(fixture('frankenstein'));
    expect(outline(book)).toEqual(['chapter | Letter 1', 'chapter | 1']);
    expect(book.sections[0]!.blocks.at(-1)).toEqual({
      type: 'attribution',
      inlines: [{ text: 'Your affectionate brother,', break: true }, { text: 'R.\u00a0Walton' }],
    });
  });

  it('Leaves of Grass: poems as chapters, books as parts', () => {
    const book = parseGutenbergHtml(fixture('leaves-of-grass'));
    expect(outline(book)).toEqual([
      'epigraph',
      'part | Book I | Inscriptions',
      'chapter | One’s-Self I Sing',
      'chapter | As I Ponder’d in Silence',
      'part | Book III | Song of Myself',
    ]);
    expect(book.sections[2]!.blocks).toHaveLength(3);
    expect(book.sections[0]!.blocks.map((block) => block.type)).toEqual(['verse', 'attribution']);
  });
});

describe('structure', () => {
  it('treats numbered divisions as subheadings within titled stories', () => {
    const book = parse(`
      <h2>I.<br>A SCANDAL IN BOHEMIA</h2><h3>I.</h3><p>One.</p><h3>II.</h3><p>Two.</p>
      <h2>II.<br>THE RED-HEADED LEAGUE</h2><p>Three.</p>`);
    expect(outline(book)).toEqual([
      'chapter | I | A Scandal in Bohemia',
      'chapter | II | The Red-Headed League',
    ]);
    expect(book.sections[0]!.blocks.map((block) => block.type)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'paragraph',
    ]);
  });

  it('takes the title from a lower heading directly below the number', () => {
    const book = parse(
      '<h2>CHAPTER ONE</h2><h3>In Which We Begin</h3><p>Text.</p><h2>EPILOGUE</h2><p>Bye.</p>',
    );
    expect(outline(book)).toEqual(['chapter | One | In Which We Begin', 'chapter | Epilogue']);
  });

  it('prefers the capitals of the title page to those of the catalogue', () => {
    const page = (title: string) => `<h1>${title}</h1><h2>I</h2><p>Text.</p>`;
    const titled = (title: string) =>
      parseGutenbergHtml(`<meta name="dc.title" content="The war of the worlds">${page(title)}`);
    expect(titled('The War of the Worlds').meta.title).toBe('The War of the Worlds');
    expect(titled('THE WAR OF THE WORLDS').meta.title).toBe('The War of the Worlds');
  });

  it('recognises chapters marked up as plain paragraphs', () => {
    const book = parse(
      '<p align="center">CHAPTER I</p><p>One.</p><p><b>CHAPTER II</b></p><p>Two.</p>',
    );
    expect(outline(book)).toEqual(['chapter | I', 'chapter | II']);
  });

  it('makes one chapter of a story without headings', () => {
    const book = parse('<h1>A Book</h1><p>by Ann Author</p><p>Once upon a time.</p>');
    expect(outline(book)).toEqual(['chapter | A Book']);
    expect(sectionText(book.sections[0]!)).toContain('Once upon a time.');
  });

  it('drops the licence whether marked up or only delimited by asterisks', () => {
    const book = parse(`
      <pre>The Project Gutenberg EBook of A Book\n*** START OF THIS PROJECT GUTENBERG EBOOK A BOOK ***</pre>
      <p>Produced by A Volunteer</p><h2>CHAPTER I</h2><p>Text.</p>
      <p>*** END OF THIS PROJECT GUTENBERG EBOOK A BOOK ***</p><h2>FULL LICENSE</h2><p>Terms.</p>`);
    expect(JSON.stringify(book)).not.toMatch(/Project Gutenberg|Volunteer|Terms/i);
    expect(outline(book)).toEqual(['chapter | I']);
  });

  it('reads “his first book” as a number, and the heading below as a title', () => {
    const book = parse(
      `<h2>HIS FIRST BOOK</h2><h3>concerning HIMSELF:</h3><p>One.</p>
       <h2>THE SECOND BOOK</h2><p>Two.</p>`,
    );
    expect(outline(book)).toEqual([
      'chapter | First Book | Concerning Himself',
      'chapter | Second Book',
    ]);
  });

  it('honours overrides', () => {
    const html = '<h2>CHAPTER I</h2><p>A.</p><h2>ADVERT</h2><p>Buy.</p><h2>VALE</h2><p>Z.</p>';
    const dropped: string[] = [];
    const book = parseGutenbergHtml(html, undefined, {
      dropSections: ['Advert'],
      sectionKinds: { vale: 'appendix' },
      onDrop: (_, text) => dropped.push(text),
    });
    expect(outline(book)).toEqual(['chapter | I', 'appendix | Vale']);
    expect(dropped).toEqual(['ADVERT', 'Buy.']);
  });
});

describe('plays', () => {
  const speech = (name: string, words: string) => `<p>${name}.<br>${words}</p>`;
  const play = parse(
    `<h2>THE SCENES OF THE PLAY</h2>
     <p><a href="#one">ACT I.</a> A garden</p><p><a href="#two">ACT II.</a> A room</p>
     <h2 id="one">FIRST ACT</h2><h3>SCENE</h3><p>A garden. Evening.</p>
     ${speech('LADY MOSS', 'Good evening, Pike.')}
     ${speech('PIKE', 'Madam. [Bows to <b>Lady Moss</b>, and goes.] Tea?').repeat(12)}
     <h2 id="two">SECOND ACT</h2>${speech('PIKE', 'Tea, madam.').repeat(12)}`,
  );

  it('has its acts for chapters and keeps the list of scenes', () => {
    expect(outline(play)).toEqual([
      'preface | The Scenes of the Play',
      'chapter | First Act',
      'chapter | Second Act',
    ]);
    expect(sectionText(play.sections[0]!)).toContain('A room');
  });

  it('runs the names into the speeches and sets directions apart', () => {
    const [scene, first, second] = play.sections[1]!.blocks;
    expect(scene).toMatchObject({
      inlines: [
        { text: 'Scene.', styles: ['smallcaps'] },
        { text: ' ' },
        { text: 'A garden. Evening.', styles: ['italic'] },
      ],
    });
    expect(first).toMatchObject({
      inlines: [{ text: 'Lady Moss.', styles: ['smallcaps'] }, { text: ' Good evening, Pike.' }],
    });
    expect(second).toMatchObject({
      inlines: [
        { text: 'Pike.', styles: ['smallcaps'] },
        { text: ' Madam. ' },
        { text: '[Bows to ', styles: ['italic'] },
        { text: 'Lady Moss', styles: ['smallcaps'] },
        { text: ', and goes.]', styles: ['italic'] },
        { text: ' Tea?' },
      ],
    });
  });

  it('leaves other books alone, whoever shouts in them', () => {
    const blocks = blocksOf('<p>PIKE.<br>He was a butler [of sorts].</p><p>So it began.</p>');
    expect(blocks[0]).toMatchObject({ inlines: [{ text: 'PIKE.', break: true }, {}] });
  });
});

describe('inline text', () => {
  it('collapses whitespace across elements and merges runs', () => {
    expect(blocksOf('<p> One <i> two</i>\n <i>three</i>&nbsp;&amp;\n<em>four </em> </p>')).toEqual([
      {
        type: 'paragraph',
        inlines: [
          { text: 'One ' },
          { text: 'two', styles: ['italic'] },
          { text: ' ' },
          { text: 'three', styles: ['italic'] },
          { text: ' & ' },
          { text: 'four', styles: ['italic'] },
        ],
      },
    ]);
  });

  it('nests styles and learns classes from the stylesheet', () => {
    const css =
      '.x1 { font-style: italic } span.x2 { font-variant: small-caps } .u { font-style: normal }';
    expect(
      blocksOf(
        '<p>A <span class="x1">b <b>c</b> <span class="u">d</span></span> <span class="x2">E</span></p>',
        css,
      ),
    ).toEqual([
      {
        type: 'paragraph',
        inlines: [
          { text: 'A ' },
          { text: 'b ', styles: ['italic'] },
          { text: 'c', styles: ['italic', 'bold'] },
          { text: ' ', styles: ['italic'] },
          { text: 'd ' },
          { text: 'E', styles: ['smallcaps'] },
        ],
      },
    ]);
  });

  it('marks a paragraph that resumes after a quotation', () => {
    const blocks = blocksOf(
      '<p>He wrote:</p><blockquote><p>Come.</p></blockquote><p>and she came.</p><p>So.</p>',
    );
    expect(blocks.map((b) => b.type === 'paragraph' && b.continuation === true)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });
});
