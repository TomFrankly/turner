import type { ShelfBook } from '@turner/core';
import {
  type ShelfArrangement,
  ShelfBrowser,
  type ShelfBrowserOptions,
  ShelfScene,
  type ShelfSceneOptions,
} from '@turner/shelf';
import { Vector3 } from 'three';
import type { Floor, Furniture } from './furniture.ts';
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
  readonly #arrange: BookshelfOptions['arrange'];

  constructor({ camera, element }: Floor, options: BookshelfOptions) {
    const { arrange, onSelect, ...rest } = options;
    this.#arrange = arrange;
    this.scene = new ShelfScene({ ...rest, arrangement: arrange(options.books) });
    this.browser = new ShelfBrowser({ shelf: this.scene, camera, element, onSelect });
  }

  get books(): ShelfBook[] {
    return this.scene.arrangement.books.map(({ bookId }) => this.scene.book(bookId)!);
  }

  fill(books: readonly ShelfBook[]): void {
    this.scene.setArrangement(this.#arrange(books), books);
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
