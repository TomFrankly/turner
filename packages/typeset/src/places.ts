import type { PageStarts, TextAnchor } from '@turner/core';

/** The words at the top of a page. */
export function anchorOfPage(starts: PageStarts, pageIndex: number): TextAnchor {
  const page = Math.max(0, Math.min(starts.section.length - 1, pageIndex));
  return { section: starts.sections[starts.section[page]!]!, offset: starts.offset[page]! };
}

/** The page on which a place in the text falls; the first page if the text no longer has it. */
export function pageOfAnchor(starts: PageStarts, anchor: TextAnchor): number {
  const section = starts.sections.indexOf(anchor.section);
  if (section < 0) return 0;
  let found = starts.section.indexOf(section);
  for (let page = found + 1; page < starts.section.length; page++) {
    if (starts.section[page] === section && starts.offset[page]! <= anchor.offset) found = page;
  }
  return Math.max(0, found);
}
