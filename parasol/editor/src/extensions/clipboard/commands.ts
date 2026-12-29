/**
 * Cut, Copy and Paste as commands, for a menu (a right-click menu, the block menu, a command bar)
 * where there is no copy or paste event to fill. Copy writes what a ⌘C would (the box-selected
 * blocks, or the selection's blocks cut to it) by the first route that works (write.ts). Paste
 * reads the system clipboard and hands it to the editor as a paste event, so it goes through every
 * paste handler in order, as ⌘V does; where reading is refused it says so through `onerror`.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { Selection, type EditorState } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import type { CommandSpec, EditorContext } from '../../core/extension';
import { nodesAt } from '../../model/blocks';
import { selectedBlocks } from '../box-select';
import { removeSelection } from '../selection-delete';
import { BLOCKS_TYPE } from './blocks-type';
import { blocksToClipboard, selectedTopLevelNodes, writesMarkdown } from './clipboard';
import { writeClipboard } from './write';

/** What a copy takes: the box-selected blocks, or the selection's blocks cut to it. */
export function copiedNodes(state: EditorState): PMNode[] {
	const boxed = nodesAt(state.doc, selectedBlocks(state));
	if (boxed.length) return boxed;
	if (state.selection instanceof CellSelection) return [cellsTable(state.selection)];
	const { from, to } = state.selection;
	return selectedTopLevelNodes(state.doc, from, to);
}

/** The selected cells as a table of their own. */
function cellsTable(selection: CellSelection): PMNode {
	const { content } = selection.content();
	const table = selection.$anchorCell.node(-1);
	return content.firstChild?.type === table.type ? content.firstChild : table.type.create(null, content);
}

/** Copies (and with `cut`, then deletes) what is selected. False when nothing is, or no route worked. */
export async function copySelection(view: EditorView, cut = false): Promise<boolean> {
	const nodes = copiedNodes(view.state);
	if (!nodes.length) return false;
	const { doc, selection } = view.state;
	const boxed = selectedBlocks(view.state);
	const ok = await writeClipboard(blocksToClipboard(nodes, writesMarkdown(view)));
	// What was copied goes, wherever the selection is by now; a page that changed meanwhile is left as it is.
	if (ok && cut && !view.isDestroyed && view.editable && view.state.doc.eq(doc)) {
		if (!boxed.length && !view.state.selection.eq(selection)) view.dispatch(view.state.tr.setSelection(Selection.fromJSON(view.state.doc, selection.toJSON())));
		let tr = view.state.tr;
		if (boxed.length) for (const pos of [...boxed].sort((a, b) => b - a)) tr.delete(pos, pos + (tr.doc.nodeAt(pos)?.nodeSize ?? 0));
		else tr = removeSelection(view.state);
		view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'cut'));
	}
	return ok;
}

/** A paste event carrying what the system clipboard holds. */
async function clipboardEvent(): Promise<ClipboardEvent | null> {
	if (typeof DataTransfer === 'undefined' || typeof navigator === 'undefined' || !navigator.clipboard) return null;
	const data = new DataTransfer();
	try {
		for (const item of await navigator.clipboard.read()) {
			for (const type of item.types) {
				const blob = await item.getType(type);
				if (type.startsWith('image/')) data.items.add(new File([blob], `pasted.${type.slice(6)}`, { type }));
				else data.setData(type === `web ${BLOCKS_TYPE}` ? BLOCKS_TYPE : type, await blob.text());
			}
		}
	} catch {
		try {
			data.setData('text/plain', await navigator.clipboard.readText());
		} catch {
			return null;
		}
	}
	return new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
}

/** Pastes what the system clipboard holds, as ⌘V would. False when the browser won't let us read it. */
export async function pasteFromClipboard(view: EditorView, onerror?: (message: string) => void): Promise<boolean> {
	const event = await clipboardEvent();
	if (!event) {
		onerror?.('The browser didn’t let the editor read the clipboard. Press ⌘V to paste.');
		return false;
	}
	view.focus();
	view.dom.dispatchEvent(event);
	return true;
}

export const clipboardCommands = (ctx: EditorContext): Record<string, CommandSpec> => ({
	'clipboard.cut': { label: 'Cut', keys: ['Mod-x'], run: (state, _dispatch, view) => !!view && copiedNodes(state).length > 0 && (void copySelection(view, true), true) },
	'clipboard.copy': { label: 'Copy', keys: ['Mod-c'], run: (state, _dispatch, view) => !!view && copiedNodes(state).length > 0 && (void copySelection(view), true) },
	'clipboard.paste': { label: 'Paste', keys: ['Mod-v'], run: (_state, _dispatch, view) => !!view && view.editable && (void pasteFromClipboard(view, ctx.options.onerror), true) },
});
