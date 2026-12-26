declare module 'virtual:jackets' {
  /** Path of the jacket made for a book, as `loadJacketSpec` reads it, by Gutenberg ID. */
  const jackets: Record<string, string>;
  export default jackets;
}

declare module 'virtual:bundled-books' {
  /** Path of each bundled book, by Gutenberg ID. */
  const books: Record<string, string>;
  export default books;
}
