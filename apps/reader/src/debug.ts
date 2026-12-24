import { FEEL } from '@turner/book';
import * as reading from '@turner/reading';
import type { Reader } from './reader.ts';

/** A handle for automated tests, present only with `?debug`. */
export function exposeForTests(reader: Reader): void {
  const { session } = reader;
  Object.assign(window, {
    __turner: {
      get state() {
        return session.book.state;
      },
      goToPage: (pageIndex: number) => session.goToPage(pageIndex),
      open: () => session.open(),
      close: () => session.close(),
      /** Runs the simulation `seconds` ahead in small steps, drawing only the last. */
      advance(seconds: number) {
        for (let left = seconds; left > 1 / 60; left -= 1 / 60) session.step(1 / 60);
        reader.step(1 / 60);
      },
      session,
      /** How paper behaves in the hand and on landing. Values can be changed as pages turn. */
      feel: FEEL,
      reader,
      /** For opening further books beside this one. */
      reading,
    },
  });
}
