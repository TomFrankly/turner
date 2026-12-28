const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

export const fold = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();

export const compareText = (a: string, b: string): number => collator.compare(a, b);

const ARTICLES: Record<string, RegExp> = {
  en: /^(?:the|an?)\s+/i,
  fr: /^(?:les?\s+|la\s+|une?\s+|des\s+|l['’]\s*)/i,
  de: /^(?:der|die|das|eine?)\s+/i,
  es: /^(?:el|la|los|las|una?)\s+/i,
  it: /^(?:(?:il|lo|la|gli|le|i|una?|uno)\s+|(?:l|un)['’]\s*)/i,
  nl: /^(?:de|het|een)\s+/i,
};

/** The title as a librarian files it: no leading article, no opening punctuation. */
export function sortTitle(title: string, language = 'en'): string {
  const bare = title.trim().replace(/^[^\p{L}\p{N}]+/u, '');
  const article = ARTICLES[language.toLowerCase().split(/[-_]/)[0]!];
  return (article && bare.replace(article, '')) || bare || title;
}

export const compareTitles = (a: string, b: string): number =>
  compareText(sortTitle(a), sortTitle(b));

const SUFFIX = /^(?:jr|sr|ii|iii|iv|esq|ph\.?d|m\.?d)\.?$/i;
/** Particles that belong to the surname in English indexing, whatever their case. */
const KEPT = new Set(['le', 'la', 'du', 'des', 'el', 'st', 'st.', 'saint', 'mac', 'mc']);
const PARTICLES = new Set(
  'de den der di da das do dos della van von zu af av ter ten bin ibn y e of'.split(' '),
);

/**
 * The name a book is filed under. Reads "Edith Wharton" and "Wharton, Edith" alike, and takes the first of
 * several authors. A capitalised particle is part of the surname (Van Doren); a lowercase one is not (van Gogh),
 * except for the French articles (Le Guin, du Maurier).
 */
export function authorSurname(author: string): string {
  const first = author.split(/\s*(?:;|&|\s(?:and|und|et|with)\s)\s*/i)[0]!.trim();
  const parts = first
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !SUFFIX.test(part) && !/^[\d?]/.test(part));
  const left = (parts[0] ?? '').split(/\s+/).filter((word) => word && !SUFFIX.test(word));
  if (parts.length > 1) {
    const given = parts[1]!.split(/\s+/).filter((w) => !/^\p{L}\.?$/u.test(w) && !PARTICLES.has(w));
    // "Karl Marx, Friedrich Engels" is a list; "García Márquez, Gabriel" is a surname first.
    const list = left.length > 1 && given.length > 1 && !isParticle(left[0]!);
    if (!list) return left.join(' ');
  }
  if (left.length < 2) return left[0] ?? '';

  let start = left.length - 1;
  while (start > 1 && isParticle(left[start - 1]!)) start--;
  while (start < left.length - 1 && PARTICLES.has(left[start]!)) {
    if (KEPT.has(left[start + 1]!.toLowerCase())) break;
    start++;
  }
  return left.slice(start).join(' ');
}

const isParticle = (word: string): boolean =>
  KEPT.has(word.toLowerCase()) || PARTICLES.has(word.toLowerCase());

/** The same for a book however its source spells, accents or punctuates it. */
export const bookIdentity = (book: { title: string; author: string }): string =>
  `${fold(sortTitle(book.title))}|${fold(authorSurname(book.author))}`;

/** What is left of a name without the surname: "jane" for "Jane Austen" and "Austen, Jane" alike. */
export function givenNames(author: string): string {
  const surname = new Set(authorIdentity(author).split(' '));
  return fold(author)
    .split(' ')
    .filter((word) => !surname.has(word))
    .join(' ');
}

export const authorIdentity = (author: string): string => fold(authorSurname(author));
