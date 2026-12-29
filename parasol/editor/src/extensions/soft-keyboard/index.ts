/**
 * Enter and Backspace from on-screen keyboards that send no key.
 *
 * Android's keyboards (Gboard, Samsung's) send a keydown that says only "229, Unidentified" for
 * every key, Enter and Backspace too, then the edit itself as a `beforeinput` (`insertParagraph`,
 * `deleteContentBackward`). ProseMirror's keymaps never see Enter or Backspace, and its own
 * fallback (reading the changed DOM and running the key it looks like) is skipped once the 229
 * keydown has been through the keymaps. So the browser splits or joins the blocks itself: a list
 * row's Enter never leaves the list, Backspace never takes back a Markdown shortcut.
 *
 * This runs those edits through the editor's own keys (`handleKeyDown`: menus, keymaps), and
 * stops the browser's when a key takes it. Only when no real key came first: a keyboard's own
 * Enter or Backspace already went through the keymaps on keydown. Never during a composition,
 * when the keyboard owns the text.
 */
import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Extension } from '../../core/extension';

/** The key each edit is. */
const KEYS: Record<string, { key: string; keyCode: number }> = {
	insertParagraph: { key: 'Enter', keyCode: 13 },
	deleteContentBackward: { key: 'Backspace', keyCode: 8 },
	deleteContentForward: { key: 'Delete', keyCode: 46 },
};

/** The key a keyboard that sends none would have pressed. */
function keyFor(inputType: string): KeyboardEvent | null {
	const key = KEYS[inputType];
	if (!key) return null;
	const event = new KeyboardEvent('keydown', { key: key.key, code: key.key, bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { value: key.keyCode });
	return event;
}

export function softKeyboardPlugin(): Plugin {
	// The keyCode of the keydown since the last edit, or undefined when there was none.
	let lastKey: number | undefined;
	const keyless = () => lastKey === undefined || lastKey === 229;
	return new Plugin({
		props: {
			handleDOMEvents: {
				keydown(_view, event) {
					lastKey = event.keyCode;
					return false;
				},
				beforeinput(view: EditorView, event: InputEvent) {
					const wasKeyless = keyless();
					lastKey = undefined;
					if (!wasKeyless || view.composing || event.isComposing) return false;
					const key = keyFor(event.inputType);
					if (!key || !view.someProp('handleKeyDown', (f) => f(view, key))) return false;
					event.preventDefault();
					return true;
				},
			},
		},
	});
}

export const softKeyboard: Extension = {
	name: 'soft-keyboard',
	// 1000: it must see every keydown, to know whether an edit came with a key.
	plugins: () => [{ plugin: softKeyboardPlugin(), priority: 1000 }],
};
