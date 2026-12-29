import type { JacketArt } from '@turner/book';
import type { BookDimensions, ShelfBook } from '@turner/core';
import { composeCover } from '@turner/cover';
import { bindingOf } from '@turner/library';
import type { JacketSize } from '@turner/reading';
import {
  type ShelfArrangement,
  ShelfBrowser,
  type ShelfBrowserOptions,
  ShelfScene,
  type ShelfSceneOptions,
} from '@turner/shelf';
import { Vector3 } from 'three';
import type { Entry, Floor, Furniture, FurnitureEvents } from './furniture.ts';
import { SHELF_WORDING } from './wording.ts';

/** A book is out of the bookcase when all of it is this far in front, cm. */
const CLEAR = 1;

export interface BookshelfOptions
  extends Omit<ShelfSceneOptions, 'arrangement'>, Required<Pick<ShelfBrowserOptions, 'onSelect'>> {
  /** Asked anew each time the shelves are filled. */
  arrange(books: readonly ShelfBook[]): ShelfArrangement;
}

/** Bookcases, with every book on a shelf. */
export class Bookshelf implements Furniture {
  readonly scene: ShelfScene;
  readonly browser: ShelfBrowser;
  readonly wording = SHELF_WORDING;
  readonly binding = 'bound';
  readonly within = [];
  readonly place = undefined;
  readonly #options: BookshelfOptions;
  readonly #floor: Floor;

  constructor(floor: Floor, options: BookshelfOptions) {
    this.#floor = floor;
    const { arrange, onSelect, ...rest } = options;
    this.#options = options;
    this.scene = new ShelfScene({ ...rest, arrangement: arrange(options.books) });
    this.browser = new ShelfBrowser({ shelf: this.scene, ...floor, onSelect });
  }

  watch({ caption }: FurnitureEvents): void {
    this.scene.addEventListener('hover', ({ book, anchor }) =>
      caption(book && { id: book.id, title: book.title, detail: book.author, anchor }),
    );
  }

  entries(canRead: (book: ShelfBook) => boolean): Entry[] {
    return this.scene.arrangement.books.map(({ bookId }) => {
      const book = this.scene.book(bookId)!;
      const { title, author } = book;
      return {
        label: `${title}${author && `, by ${author}`}${canRead(book) ? '' : ' (cover only)'}`,
        consider: () => this.consider(bookId),
        choose: () => this.#options.onSelect(bookId),
      };
    });
  }

  fill(books: readonly ShelfBook[]): void {
    this.scene.setArrangement(this.#options.arrange(books), books);
  }

  consider(bookId: string | null): void {
    if (bookId) this.browser.show(bookId);
    this.scene.hover(bookId);
  }

  back(): boolean {
    return false;
  }

  returnTo(): boolean {
    return true;
  }

  approach(bookId: string): void {
    const { x, y, z } = projected
      .copy(this.scene.poseOf(bookId)!.position)
      .project(this.#floor.camera);
    if (Math.abs(x) >= 0.95 || Math.abs(y) >= 0.9 || z >= 1) this.browser.show(bookId);
  }

  dimensionsOf(book: ShelfBook, leafCount?: number): BookDimensions {
    return bindingOf(book, leafCount);
  }

  async coverFor(book: ShelfBook, { width, height, spine }: JacketSize): Promise<JacketArt> {
    const { artwork, renewCover, renewIcon } = this.#options;
    const size = { width, height, thickness: spine };
    const given = await artwork?.artwork(book, size).catch(() => undefined);
    if (given?.front && given.spine && given.back && given.clothColor) return given as JacketArt;
    const designed = await composeCover(book, {
      size,
      ...(renewCover && { renew: (failed: string) => renewCover(book.id, failed) }),
      ...(renewIcon && { renewIcon: (failed: string) => renewIcon(book.id, failed) }),
    });
    return { ...designed, ...given };
  }

  frontOf(bookId: string): { out: Vector3; distance: number } {
    const { arrangement } = this.scene;
    const placement = this.scene.placement(bookId)!;
    const { x, z, rotation } = arrangement.bookcases.find(
      ({ index }) => index === placement.bookcase,
    )!;
    const out = new Vector3(Math.sin(rotation), 0, Math.cos(rotation));
    return { out, distance: out.x * x + out.z * z + arrangement.spec.shelfDepth + CLEAR };
  }
}

const projected = new Vector3();
