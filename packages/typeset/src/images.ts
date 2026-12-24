import type { Block, Book, ImageBlock } from '@turner/core';

/** Fetches a picture by the `src` its block gives. */
export type ImageLoader = (src: string) => Promise<Blob | ImageBitmap>;

/** Treats `src` as a URL. */
export const fetchImage: ImageLoader = async (src) => {
  const response = await fetch(src);
  if (!response.ok) throw new Error(`A picture could not be loaded (${response.status})`);
  return response.blob();
};

/**
 * Layout needs the proportions of every picture before it starts. This fills in those the book does
 * not state, and replaces pictures that cannot be loaded by their descriptions.
 */
export async function measureImages(
  book: Book,
  loadImage: ImageLoader = fetchImage,
): Promise<Book> {
  const measure = async (block: ImageBlock): Promise<Block[]> => {
    if (block.width && block.height) return [block];
    try {
      const image = await loadImage(block.src);
      const bitmap = 'close' in image ? image : await createImageBitmap(image);
      const { width, height } = bitmap;
      bitmap.close();
      return [{ ...block, width, height }];
    } catch {
      const words = block.caption?.length ? block.caption : block.alt ? [{ text: block.alt }] : [];
      if (words.length === 0) return [];
      return [{ type: 'quote', blocks: [{ type: 'paragraph', inlines: words }] }];
    }
  };
  const walk = async (blocks: Block[]): Promise<Block[]> => {
    const done = await Promise.all(
      blocks.map(async (block): Promise<Block[]> => {
        switch (block.type) {
          case 'image':
            return measure(block);
          case 'quote':
          case 'callout':
            return [{ ...block, blocks: await walk(block.blocks) }];
          case 'list': {
            const items = block.items.map(async (item) => ({
              ...item,
              blocks: await walk(item.blocks),
            }));
            return [{ ...block, items: await Promise.all(items) }];
          }
          default:
            return [block];
        }
      }),
    );
    return done.flat();
  };
  const sections = book.sections.map(async (s) => ({ ...s, blocks: await walk(s.blocks) }));
  return { ...book, sections: await Promise.all(sections) };
}

/** Every object in the book's sections. The model is plain data, so none can be missed. */
function* nodes(value: unknown): Generator<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return;
  if (!Array.isArray(value)) yield value as Record<string, unknown>;
  for (const child of Object.values(value)) yield* nodes(child);
}

/** Whether anything in the book is set in the monospaced face. */
export function usesCode(book: Book): boolean {
  for (const { type, styles } of nodes(book.sections)) {
    if (type === 'code' || type === 'equation') return true;
    if (Array.isArray(styles) && styles.includes('code')) return true;
  }
  return false;
}

/** Characters in the book, with a picture as many as would fill its place. */
export function textLength(book: Book): number {
  let length = 0;
  for (const { type, text } of nodes(book.sections)) {
    if (typeof text === 'string') length += text.length;
    else if (type === 'image') length += 600;
  }
  return length;
}
