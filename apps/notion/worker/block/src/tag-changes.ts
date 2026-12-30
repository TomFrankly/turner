import type { FilingTag } from '@turner/library';
import { bare } from './new-rows.ts';
import { unsigned } from './same-book.ts';

type Look = Pick<FilingTag, 'title' | 'icon'>;
/** `before` are the values that it has had, as `inShort` has them. */
type Change<T> = { before: Set<string>; to: T };

/** What Notion has taken, and the answer to a query does not have yet: that may take a moment, and has all of a tag. */
export class TagChanges {
  readonly #changes = new Map<string, { [Name in keyof Look]?: Change<NonNullable<Look[Name]>> }>();

  /** @param tag as the query has it */
  add(tag: FilingTag, { title, icon }: Partial<Look>): void {
    const id = bare(tag.id);
    const { title: oldTitle, icon: oldIcon } = this.#changes.get(id) ?? {};
    this.#changes.set(id, {
      ...(title === undefined
        ? oldTitle && { title: oldTitle }
        : { title: next(oldTitle, tag.title, title) }),
      ...(icon === undefined
        ? oldIcon && { icon: oldIcon }
        : { icon: next(oldIcon, tag.icon, icon) }),
    });
  }

  /** The tag as it is to be shown. Whatever a query has that is neither old nor awaited was changed in Notion later. */
  on(tag: FilingTag): FilingTag {
    const id = bare(tag.id);
    const changes = this.#changes.get(id);
    if (!changes) return tag;
    const { title, icon } = changes;
    if (title && !isAwaited(title, tag.title)) delete changes.title;
    if (icon && !isAwaited(icon, tag.icon)) delete changes.icon;
    if (!changes.title && !changes.icon) this.#changes.delete(id);
    return {
      ...tag,
      ...(changes.title && { title: changes.title.to }),
      ...(changes.icon && { icon: changes.icon.to }),
    };
  }
}

type Value = Look[keyof Look];

function next<T extends Value>(change: Change<T> | undefined, now: Value, to: T): Change<T> {
  // Between two changes the query may answer with the first of them.
  const before = new Set([...(change ? [...change.before, inShort(change.to)] : []), inShort(now)]);
  before.delete(inShort(to));
  return { before, to };
}

const isAwaited = (change: Change<unknown>, now: Value): boolean => change.before.has(inShort(now));

/** The address of a picture is signed anew in every answer. */
const inShort = (value: Value): string =>
  value === undefined || typeof value === 'string'
    ? (value ?? '')
    : 'url' in value
      ? unsigned(value.url)
      : value.emoji;
