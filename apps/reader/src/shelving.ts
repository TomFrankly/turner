import { deskPose, type ClosedBookPose, type ReadingSession } from '@turner/reading';
import type { Study } from '@turner/scene';

/** For `?stage=air`: the desk stands in for a shelf, from which the book is taken up and put back. */
export class Shelving {
  readonly #session: ReadingSession;
  readonly #place: ClosedBookPose;
  #away = false;

  constructor(session: ReadingSession, study: Study, canvas: HTMLElement) {
    this.#session = session;
    this.#place = deskPose(session.book, study.bookAnchor);
    canvas.addEventListener('click', () => this.takeUp());
    void session.arriveFrom(this.#place);
  }

  /** True if there was a book to take up. */
  takeUp(): boolean {
    if (!this.#away) return false;
    this.#away = false;
    void this.#session.arriveFrom(this.#place, { open: true });
    return true;
  }

  putBack(): void {
    if (this.#away) return;
    void this.#session.leaveTo(this.#place).then((there) => (this.#away = there));
  }
}
