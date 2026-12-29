import type { FolderView } from '@turner/cabinet';
import type { Scale } from './ui/scale-row.ts';

/** `full`: the book is carried to a desk and read there. `light`: it opens before the shelves. */
export type Way = 'full' | 'light';

export const WAYS: readonly Way[] = ['full', 'light'];

/** @param near what it is called to read before the furniture */
export const ways = (near: string) =>
  ({
    key: 'way',
    label: 'Read',
    steps: [
      { value: 'full', name: 'At the desk' },
      { value: 'light', name: near },
    ],
    round: true,
  }) satisfies Omit<Scale, 'steps'> & { steps: readonly { name: string; value: Way }[] };

/** How an open folder is looked through. */
export const FOLDER_VIEWS: readonly FolderView[] = ['contents', 'flick'];

export const folderViews = {
  key: 'folder',
  label: 'Folders',
  steps: [{ name: 'Contents page' }, { name: 'Flick through' }],
  round: true,
} satisfies Scale;

/** The desk is some 3 MB more to fetch and a second room to draw; in a small frame little of it would be seen. */
export function chooseWay(host: HTMLElement): Way {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  const modest =
    connection?.saveData || matchMedia('(pointer: coarse)').matches || host.clientWidth < 640;
  return modest ? 'light' : 'full';
}
