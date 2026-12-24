import type { Reader } from './reader.ts';

/** A handle for automated tests, present only with `?debug`. */
export function exposeForTests(reader: Reader): void {
  Object.assign(window, {
    __turner: {
      get state() {
        return reader.book.state;
      },
      goToPage: (pageIndex: number) => reader.goToPage(pageIndex),
      open: () => reader.book.open(),
      close: () => reader.book.close(),
      /** Runs the simulation `seconds` ahead in small steps, drawing only the last. */
      advance(seconds: number) {
        for (let left = seconds; left > 1 / 60; left -= 1 / 60) reader.book.update(1 / 60);
        reader.step(1 / 60);
      },
      reader,
    },
  });
}
