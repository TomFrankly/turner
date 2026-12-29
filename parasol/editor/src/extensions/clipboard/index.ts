/**
 * Copy and cut of whole blocks: nested lists as HTML for other apps, Markdown (or bare text) as
 * the text, the editor's own type for a lossless paste back, pictures as pictures; and Cut, Copy
 * and Paste as commands for menus. Pasting is the paste extension's.
 */
import type { Extension } from '../../core/extension';
import { buildClipboardPlugin } from './clipboard';
import { clipboardCommands } from './commands';

declare module '../../core/options' {
	interface EditorOptions {
		/**
		 * Plain text is Markdown (default): a copy writes Markdown as its text, and pasted text that
		 * reads as Markdown becomes blocks. False: bare text both ways.
		 */
		markdownText?: boolean;
	}
}

export { blocksInHtml, BLOCKS_TYPE, decodeBlocks, encodeBlocks, htmlWithBlocks } from './blocks-type';
export { bareText, blocksToClipboard, buildClipboardPlugin, fillClipboard, selectedTopLevelNodes, selectionCopiesBlocks, writesMarkdown, type ClipboardPayload } from './clipboard';
export { copiedNodes, copySelection, pasteFromClipboard } from './commands';
export { blockHtml, blocksHtml, inlineHtml, listRunHtml, type ClipboardHTML } from './html';
export { writeAttempts, writeClipboard, type ClipboardWrite } from './write';

export const clipboard: Extension = {
	name: 'clipboard',
	commands: clipboardCommands,
	// 300: after the box selection's copy (400), before the text pastes; a copy of whole blocks writes nested lists and Markdown.
	plugins: () => [{ plugin: buildClipboardPlugin(), priority: 300 }],
};
