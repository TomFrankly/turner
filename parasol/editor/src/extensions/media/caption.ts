/**
 * A picture's caption: plain text typed under it, in a field of its own inside the picture's view
 * (the picture is an atom, so the caption is an attribute, not document text).
 *
 * - It is stored as it is typed, all of one sitting in one undo step.
 * - Left empty, it is gone when the field loses focus (the caption attribute goes back to null).
 * - Enter leaves it for a new paragraph under the picture; Escape leaves it with the picture selected.
 * - Its own keys stay its own (the picture view's `stopEvent`), so ⌘Z there is the field's undo.
 */

export type CaptionHooks = {
	/** The caption changed: `join` is false for the first change since the field took focus. */
	change(caption: string | null, join: boolean): void;
	/** Enter (`after`: a paragraph under the picture) or Escape (`select`: the picture). */
	leave(how: 'after' | 'select'): void;
};

export class Caption {
	readonly dom: HTMLDivElement;
	private stored: string | null = null;
	private joined = false;

	constructor(private hooks: CaptionHooks) {
		const el = document.createElement('div');
		el.className = 'ref-caption';
		el.setAttribute('contenteditable', 'plaintext-only');
		el.setAttribute('role', 'textbox');
		el.setAttribute('aria-label', 'Caption');
		el.setAttribute('data-placeholder', 'Write a caption');
		el.spellcheck = true;
		el.addEventListener('focus', this.onFocus);
		el.addEventListener('input', this.onInput);
		el.addEventListener('blur', this.onBlur);
		el.addEventListener('keydown', this.onKey);
		this.dom = el;
		this.show(null);
	}

	get editing(): boolean {
		return this.dom.ownerDocument.activeElement === this.dom;
	}

	/** Draws the stored caption, unless it is being typed (the field then holds the newer text). */
	show(caption: string | null): void {
		this.stored = caption;
		if (!this.editing && (this.dom.textContent ?? '') !== (caption ?? '')) this.dom.textContent = caption ?? '';
		this.dom.hidden = caption === null && !this.editing;
	}

	/** Opens the field (the picture's Caption button) with the caret at its end. */
	start(): void {
		this.dom.hidden = false;
		this.dom.focus();
		const sel = this.dom.ownerDocument.getSelection();
		sel?.selectAllChildren(this.dom);
		sel?.collapseToEnd();
	}

	destroy(): void {
		this.dom.removeEventListener('focus', this.onFocus);
		this.dom.removeEventListener('input', this.onInput);
		this.dom.removeEventListener('blur', this.onBlur);
		this.dom.removeEventListener('keydown', this.onKey);
	}

	private text = () => (this.dom.textContent ?? '').replace(/\s+/g, ' ');

	private commit(caption: string | null) {
		if (caption === this.stored) return;
		this.stored = caption;
		this.hooks.change(caption, this.joined);
		this.joined = true;
	}

	private onFocus = () => {
		this.joined = false;
		this.dom.hidden = false;
	};
	// While typing, the text is kept as typed (a space at the end stays); trimmed when the field is left.
	private onInput = () => this.commit(this.text());
	private onBlur = () => {
		const text = this.text().trim();
		this.commit(text ? text : null);
		this.dom.textContent = this.stored ?? '';
		this.dom.hidden = this.stored === null;
	};
	private onKey = (e: KeyboardEvent) => {
		if (e.isComposing) return;
		if (e.key === 'Enter' || e.key === 'Escape') {
			e.preventDefault();
			this.dom.blur();
			this.hooks.leave(e.key === 'Enter' ? 'after' : 'select');
		}
	};
}
