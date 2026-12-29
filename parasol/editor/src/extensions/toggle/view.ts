/**
 * A toggle as the editor draws it: the chevron in the gutter beside its summary (as tall as the
 * summary's first line), then the summary and the blocks, which are hidden while it's closed. An
 * open toggle with nothing inside says so, and a click there starts its first block. The chevron
 * is out of the tab order (the keyboard's way is Mod+Enter in the summary, as the grip's is ⌘/), says
 * whether it's open (`aria-expanded`), and a host may dress it (a tooltip: `toggleChevron`).
 */
import type { Node } from 'prosemirror-model';
import type { Decoration, EditorView, NodeView, ViewMutationRecord } from 'prosemirror-view';
import { addBlockInside, flipToggle } from './commands';
import { SUMMARY, summaryLevel, TOGGLE } from './schema';

/** What a host does to each chevron (a tooltip): `update` hears whether its toggle is open; `destroy` undoes it. */
export type ChevronDress = (el: HTMLButtonElement) => { update?(open: boolean): void; destroy?(): void } | void;

declare module '../../core/options' {
	interface EditorOptions {
		/** Dresses each toggle's chevron (PageEditor gives it a tooltip). */
		toggleChevron?: ChevronDress;
	}
}

const CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
const mac = () => /Mac|iP(hone|[oa]d)/.test(globalThis.navigator?.platform ?? '');

export class ToggleView implements NodeView {
	dom: HTMLElement;
	contentDOM: HTMLElement;
	private chevron: HTMLButtonElement;
	private empty: HTMLElement;
	private dress: Exclude<ReturnType<ChevronDress>, void> | undefined;

	constructor(
		private node: Node,
		view: EditorView,
		getPos: () => number | undefined,
		decorations: readonly Decoration[],
		dress?: ChevronDress,
	) {
		this.dom = document.createElement('div');
		this.dom.className = 'pm-toggle';
		this.chevron = document.createElement('button');
		this.chevron.type = 'button';
		this.chevron.className = 'pm-toggle-chevron';
		this.chevron.contentEditable = 'false';
		this.chevron.tabIndex = -1;
		this.chevron.innerHTML = CHEVRON;
		this.chevron.setAttribute('aria-keyshortcuts', mac() ? 'Meta+Enter' : 'Control+Enter');
		this.chevron.dataset.testid = 'toggle-chevron';
		// The caret stays where it is.
		this.chevron.addEventListener('mousedown', (e) => e.preventDefault());
		this.chevron.addEventListener('click', () => {
			const pos = getPos();
			if (pos !== undefined) flipToggle(view, pos);
		});
		this.contentDOM = document.createElement('div');
		this.contentDOM.className = 'pm-toggle-content';
		this.empty = document.createElement('div');
		this.empty.className = 'pm-toggle-empty';
		this.empty.contentEditable = 'false';
		this.empty.textContent = 'Empty toggle. Click to add a block.';
		this.empty.addEventListener('mousedown', (e) => {
			e.preventDefault();
			const pos = getPos();
			if (pos !== undefined) addBlockInside(view, pos);
		});
		this.dom.append(this.chevron, this.contentDOM, this.empty);
		this.dress = dress?.(this.chevron) || undefined;
		this.show(decorations);
	}

	private show(decorations: readonly Decoration[]) {
		const open = decorations.some((d) => (d.spec as { open?: boolean }).open);
		this.dom.classList.toggle('is-open', open);
		this.dom.classList.toggle('is-hollow', this.node.childCount < 2);
		// A toggle heading's chevron is as tall as its heading's line.
		const level = this.node.firstChild?.type.name === SUMMARY ? summaryLevel(this.node.firstChild.attrs.heading) : 0;
		if (level) this.dom.dataset.heading = String(level);
		else delete this.dom.dataset.heading;
		this.chevron.setAttribute('aria-expanded', String(open));
		this.chevron.setAttribute('aria-label', open ? 'Close' : 'Open');
		this.dress?.update?.(open);
	}

	update(node: Node, decorations: readonly Decoration[]) {
		if (node.type.name !== TOGGLE) return false;
		this.node = node;
		this.show(decorations);
		return true;
	}

	stopEvent(event: Event) {
		const target = event.target as globalThis.Node;
		return this.chevron.contains(target) || this.empty.contains(target);
	}

	ignoreMutation(m: ViewMutationRecord) {
		return (m.type === 'attributes' && m.target === this.dom) || this.chevron.contains(m.target) || this.empty.contains(m.target);
	}

	destroy() {
		this.dress?.destroy?.();
	}
}

/**
 * A summary in the editor is a plain block (a `<summary>` outside `<details>` is the browser's to
 * style); a toggle heading's is its heading (`h2`), so it reads and is styled as one.
 */
export const summaryView = (node: Node): NodeView => {
	const level = summaryLevel(node.attrs.heading);
	const dom = document.createElement(level ? `h${level}` : 'div');
	dom.className = 'pm-toggle-summary';
	if (level) dom.dataset.heading = String(level);
	return { dom, contentDOM: dom, update: (next) => next.type === node.type && summaryLevel(next.attrs.heading) === level };
};
