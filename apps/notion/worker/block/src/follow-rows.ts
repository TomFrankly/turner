import type {
  DataSourceQuerySnapshot,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';

/** The most rows that Notion returns for one query. There is no way to ask for the next ones. */
export const rowLimit = 999;

/**
 * Follows the rows of a data source. They are sorted by title, so that when there are too many, the same ones are always
 * there.
 * @param fromBothEnds also asks for the last ones by title if there are too many, which makes twice as many
 */
export function followRows(
  source: NotionDataSource,
  listener: (snapshot: DataSourceQuerySnapshot) => void,
  { fromBothEnds = false } = {},
): () => void {
  const follow = (
    direction: 'ascending' | 'descending',
    onSnapshot: (snapshot: DataSourceQuerySnapshot) => void,
  ) =>
    source
      .createQuery({ sorts: [{ key: 'title', direction }] })
      .subscribe({ limit: rowLimit, onSnapshot });

  let first: DataSourceQuerySnapshot | undefined;
  let last: DataSourceQuerySnapshot | undefined;
  let stopLast: (() => void) | undefined;
  const stopFirst = follow('ascending', (next) => {
    first = next;
    if (!fromBothEnds || !next.hasMore) return listener(next);
    stopLast ??= follow('descending', (next) => {
      last = next;
      update();
    });
    update();
  });
  return () => {
    stopFirst();
    stopLast?.();
  };

  function update(): void {
    // Nothing is said until both have arrived, or everything would be put in order twice.
    if (first && last && (last.status !== 'loading' || last.items.length > 0))
      listener(first.hasMore ? joined(first, last) : first);
  }
}

/** The rows of two queries that begin at opposite ends. If they meet, nothing is missing. */
export function joined(
  first: DataSourceQuerySnapshot,
  last: DataSourceQuerySnapshot,
): DataSourceQuerySnapshot {
  const idOf = ({ page }: DataSourceQuerySnapshot['items'][number]) => page.target.pageId;
  const known = new Set(first.items.map(idOf));
  const others = last.items.filter((item) => !known.has(idOf(item))).reverse();
  const meet = others.length < last.items.length;
  return {
    ...first,
    items: [...first.items, ...others],
    hasMore: !meet,
  } as DataSourceQuerySnapshot;
}
