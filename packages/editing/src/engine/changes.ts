import {
  atomic,
  type EditorState,
  type Node,
  Plugin,
  ReplaceStep,
  TextSelection,
  type Transaction,
} from '@parasolui/editor';
import type { Draft } from '../draft.ts';
import type { Bridge } from './bridge.ts';
import { settle } from './settle.ts';

/** What ProseMirror's history puts on a change that it undoes or redoes. */
const HISTORY = 'history$';

const REARRANGED = 'turner-rearranged';

/**
 * Makes the editor's text and selection those of a draft. A change of the text is one step for undo, with this label; with
 * null it is none, and not undone either.
 */
export function become(
  state: EditorState,
  bridge: Bridge,
  draft: Draft,
  label: string | null,
): Transaction {
  const transaction = state.tr;
  if (draft.document !== bridge.documentOf(state.doc)) {
    replaceChanged(transaction, bridge.nodeOf(draft.document));
    if (label === null) transaction.setMeta('addToHistory', false);
    else atomic(transaction, label);
    if (draft.rearranged) transaction.setMeta(REARRANGED, true);
  }
  select(transaction, bridge, draft);
  return transaction;
}

function select(
  transaction: Transaction,
  bridge: Bridge,
  { selection: { anchor, focus } }: Pick<Draft, 'selection'>,
): void {
  const { doc } = transaction;
  const from = bridge.positionIn(doc, anchor);
  const to = bridge.positionIn(doc, focus);
  if (from !== null && to !== null) transaction.setSelection(TextSelection.create(doc, from, to));
}

/** Keeps every change of the editor to what can be saved: see `settle`. */
export const settling = (bridge: Bridge): Plugin =>
  new Plugin({
    appendTransaction(all, before, after) {
      if (!all.some(({ docChanged }) => docChanged)) return null;
      // What comes back this way was settled when it was made.
      if (
        all.some((transaction) => transaction.getMeta(HISTORY) || transaction.getMeta(REARRANGED))
      )
        return null;
      const document = settle(bridge.documentOf(before.doc), bridge.documentOf(after.doc));
      const transaction = after.tr;
      replaceChanged(transaction, bridge.nodeOf(document));
      if (!transaction.docChanged) return null;
      const anchor = bridge.placeOf(after.doc, after.selection.anchor);
      const focus = bridge.placeOf(after.doc, after.selection.head);
      if (anchor && focus) select(transaction, bridge, { selection: { anchor, focus } });
      return transaction;
    },
  });

/** Changes no more than what is different, so that places in the rest hold and the history stays small. */
function replaceChanged(transaction: Transaction, target: Node): void {
  const { doc } = transaction;
  const start = doc.content.findDiffStart(target.content);
  if (start === null) return;
  let { a, b } = doc.content.findDiffEnd(target.content)!;
  // What is repeated can be found from both ends.
  const overlap = start - Math.min(a, b);
  if (overlap > 0) [a, b] = [a + overlap, b + overlap];
  transaction.step(new ReplaceStep(start, a, target.slice(start, b)));
}
