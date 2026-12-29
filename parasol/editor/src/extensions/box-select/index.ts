/**
 * Box selection of whole blocks (Notion's): drag a box in the margin, then delete, copy, cut or
 * move the blocks it took. The plugin keeps the state and the keys; `initBoxSelect` (draw.ts)
 * lets a press in the margin draw the box, called by the page UI.
 */
import type { Extension } from '../../core/extension'
import { boxSelectPlugin } from './box-select'
import { hideSelection } from '../../core/hidden-selection'
import { hasBlockSelection } from './state'
import { blockSelectionUndo } from './undo'

export { boxSelectPlugin, secondaryPress } from './box-select'
export { initBoxSelect } from './draw'
export { hasBlockSelection, holdBlockSelection, selectBlocks, selectBlocksTr, selectedBlocks, withBlockSelection } from './state'
export { extendedSelection, gripSelection, textSelectionBlocks, toggledSelection } from './shape'

export const boxSelect: Extension = {
	name: 'box-select',
	requires: ['clipboard', 'list', 'paragraph'],
	// 400: before the clipboard (300) and the keymap (100), so its keys (Backspace, ↑ ↓, Enter) and its copy win while blocks are selected.
	// -1: undo's block selection, read after the history (0) has taken the change (undo.ts).
	plugins: () => [
		{ plugin: boxSelectPlugin(), priority: 400 },
		{ plugin: blockSelectionUndo(), priority: -1 },
		// While blocks are selected, only they read as selected. Decorations only, so its place changes nothing.
		{ plugin: hideSelection(hasBlockSelection), priority: 30 },
	],
}
