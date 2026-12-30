import type { InkColor } from '@turner/core';

export interface PageInk extends Record<InkColor, string> {
  paper: string;
  /** Lines and dots printed on the paper: still there in warm light, and quieter than any writing. */
  ruling: string;
}

/** Warm book paper and an ink that is not quite black. */
export const defaultInk: PageInk = {
  paper: '#f4ecdc',
  ruling: '#a1b7ca',
  text: '#211c18',
  muted: '#6d6257',
  accent: '#7c2a20',
  highlight: '#efdc93',
};
