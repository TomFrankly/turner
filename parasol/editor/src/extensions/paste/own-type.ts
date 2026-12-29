/**
 * A paste of the editor's own clipboard type (a block copy from this or another editor with the
 * same nodes): the blocks as they were copied, with new ids, fitted to where they land like any
 * pasted blocks (fit.ts). Before every other reading of the paste, since nothing says more.
 */
import type { EditorView } from 'prosemirror-view';
import type { PasteHandler } from '../../core/extension';
import { blocksInHtml, BLOCKS_TYPE, decodeBlocks } from '../clipboard';
import { pasteFitted } from './fit';

function pasteOwnType(view: EditorView, event: ClipboardEvent): boolean {
	const data = event.clipboardData;
	if (!data || view.state.selection.$from.parent.type.spec.code) return false;
	let raw = '';
	try {
		raw = data.getData(BLOCKS_TYPE) || blocksInHtml(data.getData('text/html'));
	} catch {
		return false;
	}
	const nodes = decodeBlocks(raw, view.state.schema);
	if (!nodes || !pasteFitted(view, nodes)) return false;
	event.preventDefault();
	return true;
}

export const ownTypePaste: PasteHandler = { name: 'own-type', priority: 970, handlePaste: pasteOwnType };
