/**
 * A picture in the editor: centred, as wide as it was made (a percent of the page) or its own size,
 * with a handle on each side to resize it around its centre (resize-drag.ts), a Caption button and
 * the caption under it (caption.ts), and a selected ring that doesn't flash while arrowing past
 * (selected-look.ts). A picture the app keeps as a file loads through a shared object URL
 * (object-urls.ts).
 *
 * A picture with a side (`{align=right}` in its Markdown attribute block, align.ts) sits at that side
 * with the text beside it, the block itself as wide as the picture; a width in pixels there
 * (`width=300`) is its width until someone resizes it.
 *
 *   div.ref-picture                 the block, full width (the picture's width when it has a side)
 *     div.ref-picture-box           the picture's width; centred
 *       div.ref-picture-frame       the picture and its controls
 *         img.ref-image
 *         span.ref-resize ×2        side handles
 *         button.ref-picture-caption-button
 *       div.ref-caption
 *
 * Every picture loads lazily and decodes off the main thread. Its space is kept before it
 * loads when its size is known: from the app's media service (`MediaPaths.size`), else from its
 * attribute block (`{width=800 height=600}`), as CSS variables the stylesheet turns into the box's
 * width and the picture's aspect-ratio, so the text under it doesn't move when it arrives. With
 * `MediaPaths.srcset` the browser picks a copy as wide as the picture is shown.
 *
 * Plain DOM, no Svelte: the page UI dresses it (the lightbox on the picture, tooltips on the
 * controls) through `PictureDress`.
 */
import type { Node } from 'prosemirror-model';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView, NodeView } from 'prosemirror-view';
import type { MediaPaths } from '../../core/services';
import { pictureAlign, picturePixels, pictureSize, type PictureSize } from './align';
import { deletePicture, duplicateBlock, setPictureAlt, setPictureCaption, setPictureLink, setPicturePixels, setPictureWidth } from './attrs';
import { canTrash } from './paths';
import { readWidth } from './width';
import { Caption } from './caption';
import { paragraphAfterSelectedNode } from './commands';
import { holdObjectUrl, releaseObjectUrl } from './object-urls';
import { startResize } from './resize-drag';
import { SelectedLook } from './selected-look';

/** How the page UI dresses a picture: each returns its clean-up. */
export type PictureDress = {
	/** The picture itself (the lightbox on double-click). */
	picture?: (img: HTMLImageElement) => (() => void) | void;
	/** A control's tooltip. */
	tip?: (el: HTMLElement, text: string) => (() => void) | void;
	/**
	 * The picture's bar, in place of the lone Caption button: drawn into the picture's frame
	 * `el` (its top-right corner, marked `data-picture-bar` so its events stay its own), and told
	 * what the picture is now on every change.
	 */
	bar?: (el: HTMLElement, control: PictureControl) => PictureBar;
};

/** What a picture's bar shows. */
export type PictureLook = {
	/** Its alt text ('' for none). */
	alt: string;
	/** It has a caption (or one is being typed), so the bar doesn't offer one. */
	caption: boolean;
	/** The address Download saves: `MediaPaths.original`, else what the page loads. */
	file: string;
	/** The page can be changed (not read-only). */
	editable: boolean;
	/** The address a click on it opens ('' for none). */
	link: string;
	/** Delete moves its file to the app's trash too (`MediaPaths.trash`, and the picture is one of the app's files: `canTrash`). */
	trash: boolean;
};

/** What a picture's bar can do to its picture. */
export type PictureControl = {
	look(): PictureLook;
	/** Opens the caption field under the picture. */
	caption(): void;
	/** Stores the alt text (one undo step); '' takes it away. */
	setAlt(alt: string): void;
	/** Puts the caret back in the page with the picture selected (the alt flyout closed). */
	select(): void;
	/** The picture's img (to open it in the lightbox, or copy it). */
	img(): HTMLImageElement;
	/** Stores the address a click on it opens (one undo step); null takes it away. */
	setLink(link: string | null): void;
	/** Puts a copy of it right after it. */
	duplicate(): void;
	/**
	 * Delete: takes it out of the page. When `look().trash`, its file goes to the app's trash
	 * first (unless another picture on the page shows it), and it stays when the file couldn't be
	 * moved (`deletePicture`).
	 */
	remove(): Promise<void>;
};

/** A drawn bar. */
export type PictureBar = { update(look: PictureLook): void; destroy(): void };

// Lucide's `captions`, as an SVG string (this is plain DOM: it can't mount ParasolIcon).
const CAPTION_SVG =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="14" x="3" y="5" rx="2" ry="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/></svg>';

export class PictureView implements NodeView {
	readonly dom: HTMLElement;
	private box: HTMLElement;
	private frame: HTMLElement;
	private img: HTMLImageElement;
	/** The lone Caption button, when the page UI gives no bar. */
	private captionButton: HTMLButtonElement | null = null;
	private bar: PictureBar | null = null;
	private caption: Caption;
	private selected: SelectedLook;
	private cleanups: Array<() => void> = [];
	private node: Node;
	private src: string | null = null;
	/** The stored picture whose object URL this view holds. */
	private heldKey: string | null = null;
	private resizing = false;
	/** At the left or the right, with the text beside it. */
	private sided = false;
	/** The stored width as CSS (a percent, or pixels from its attribute block), or ''. */
	private css = '';

	constructor(
		node: Node,
		private view: EditorView,
		private getPos: () => number | undefined,
		private paths: MediaPaths,
		dress: PictureDress = {},
	) {
		this.node = node;
		const el = (tag: string, cls: string) => Object.assign(document.createElement(tag), { className: cls });
		this.dom = el('div', 'ref-picture');
		this.dom.contentEditable = 'false';
		this.box = el('div', 'ref-picture-box');
		this.frame = el('div', 'ref-picture-frame');
		this.img = el('img', 'ref-image') as HTMLImageElement;
		this.img.draggable = true;
		// Only pictures near the screen load, and decoding one doesn't hold up typing.
		this.img.setAttribute('loading', 'lazy');
		this.img.setAttribute('decoding', 'async');
		this.img.referrerPolicy = 'no-referrer';
		this.frame.append(this.img);

		for (const side of ['left', 'right'] as const) {
			const handle = el('span', `ref-resize ref-resize-${side}`);
			handle.setAttribute('aria-hidden', 'true');
			handle.addEventListener('pointerdown', (e) => this.resize(e, side));
			this.frame.append(handle);
			this.keep(dress.tip?.(handle, 'Drag to resize'));
		}

		this.caption = new Caption({ change: this.onCaption, leave: this.onLeave });
		if (dress.bar) {
			this.bar = dress.bar(this.frame, {
				look: () => this.look(),
				caption: () => {
					this.caption.start();
					this.bar?.update(this.look());
				},
				setAlt: (alt) => {
					const pos = this.getPos();
					if (pos !== undefined && this.view.editable) setPictureAlt(this.view, pos, alt);
				},
				select: () => this.onLeave('select'),
				img: () => this.img,
				setLink: (link) => {
					const pos = this.getPos();
					if (pos !== undefined && this.view.editable) setPictureLink(this.view, pos, link);
				},
				duplicate: () => {
					const pos = this.getPos();
					if (pos !== undefined && this.view.editable) duplicateBlock(this.view, pos);
				},
				remove: async () => {
					const pos = this.getPos();
					if (pos !== undefined && this.view.editable) await deletePicture(this.view, pos, this.paths);
				},
			});
			// A page that turned read-only since the last change: the bar is told when it next shows (pointed at, or focused).
			this.frame.addEventListener('pointerenter', this.onEnter);
			this.frame.addEventListener('focusin', this.onEnter);
		} else {
			const button = (this.captionButton = el('button', 'ref-picture-caption-button') as HTMLButtonElement);
			button.type = 'button';
			button.setAttribute('aria-label', 'Caption');
			button.innerHTML = CAPTION_SVG;
			button.addEventListener('click', this.onCaptionButton);
			this.keep(dress.tip?.(button, 'Caption'));
			this.frame.append(button);
		}

		this.box.append(this.frame, this.caption.dom);
		this.dom.append(this.box);
		this.selected = new SelectedLook(this.dom);
		this.keep(dress.picture?.(this.img));
		this.draw(node);
	}

	update(node: Node): boolean {
		if (node.type !== this.node.type) return false;
		this.node = node;
		this.draw(node);
		return true;
	}

	selectNode(): void {
		this.selected.select();
	}
	deselectNode(): void {
		this.selected.deselect();
	}

	/** The controls and the caption keep their own events; the rest selects and drags the picture. */
	stopEvent(e: Event): boolean {
		const t = e.target as globalThis.Node | null;
		if (!t || t === this.img || !this.dom.contains(t)) return false;
		if (this.resizing && e.type.startsWith('pointer')) return true;
		return this.caption.dom.contains(t) || !!this.captionButton?.contains(t) || (!!this.bar && !!(t as Element).closest?.('[data-picture-bar]')) || (t as Element).classList?.contains('ref-resize');
	}

	ignoreMutation(): boolean {
		return true;
	}

	destroy(): void {
		this.selected.destroy();
		this.bar?.destroy();
		this.frame.removeEventListener('pointerenter', this.onEnter);
		this.frame.removeEventListener('focusin', this.onEnter);
		this.caption.destroy();
		for (const off of this.cleanups) off();
		this.release();
	}

	private keep(off: (() => void) | void) {
		if (typeof off === 'function') this.cleanups.push(off);
	}

	private draw(node: Node) {
		const width = readWidth(node.attrs.width);
		const align = pictureAlign(node);
		this.sided = align === 'left' || align === 'right';
		this.css = width !== null ? `${width}%` : picturePixels(node) !== null ? `${picturePixels(node)}px` : '';
		this.dom.toggleAttribute('data-sized', this.css !== '');
		if (align) this.dom.setAttribute('data-align', align);
		else this.dom.removeAttribute('data-align');
		if (!this.resizing) this.size(this.css);
		this.reserve(this.paths.size?.(String(node.attrs.src ?? '')) ?? pictureSize(node));
		this.img.alt = String(node.attrs.alt ?? '');
		this.caption.show(typeof node.attrs.caption === 'string' ? node.attrs.caption : null);
		if (this.captionButton) this.captionButton.hidden = typeof node.attrs.caption === 'string';
		this.load(String(node.attrs.src ?? ''));
		this.bar?.update(this.look());
	}

	/** What the bar shows now. */
	private look(): PictureLook {
		const src = String(this.node.attrs.src ?? '');
		return {
			alt: String(this.node.attrs.alt ?? ''),
			caption: typeof this.node.attrs.caption === 'string' || !this.caption.dom.hidden,
			// A picture the app keeps as a file is shown from an object URL: Copy and Download read that.
			file: src ? (this.paths.original?.(src) ?? (/^blob:/.test(this.img.src) ? this.img.src : this.paths.url(src))) : '',
			editable: this.view.editable,
			link: typeof this.node.attrs.link === 'string' ? this.node.attrs.link : '',
			trash: canTrash(src, this.paths),
		};
	}

	private onEnter = () => this.bar?.update(this.look());

	/** Keeps the picture's space before it loads: its width and height as the stylesheet's variables. */
	private reserve(size: PictureSize | null) {
		const ok = !!size && size.width > 0 && size.height > 0 && Number.isFinite(size.width) && Number.isFinite(size.height);
		this.dom.toggleAttribute('data-reserved', ok);
		this.dom.style.setProperty('--ref-picture-w', ok ? String(size!.width) : '');
		this.dom.style.setProperty('--ref-picture-h', ok ? String(size!.height) : '');
		if (!ok) {
			this.dom.style.removeProperty('--ref-picture-w');
			this.dom.style.removeProperty('--ref-picture-h');
		}
	}

	/** Draws a width: on the block when the picture has a side (its box fills it), else on the box. */
	private size(css: string) {
		this.dom.style.width = this.sided ? css : '';
		this.box.style.width = this.sided && css ? '100%' : css;
	}

	private load(src: string) {
		if (src === this.src) return;
		this.src = src;
		this.release();
		const blob = src ? this.paths.blob?.(src) : null;
		// Copies at other widths (before the address, so the browser picks once); not for a file the app keeps.
		const srcset = src && !blob ? this.paths.srcset?.(src) : null;
		if (srcset) {
			// `auto`: as wide as the picture is laid out (a lazy picture's own width); else the page's.
			this.img.sizes = 'auto, 100vw';
			this.img.srcset = srcset;
		} else {
			this.img.removeAttribute('srcset');
			this.img.removeAttribute('sizes');
		}
		if (!blob) {
			this.img.src = src ? this.paths.url(src) : '';
			return;
		}
		this.heldKey = src;
		holdObjectUrl(src, () => blob).then(
			(url) => this.src === src && (this.img.src = url),
			() => this.src === src && (this.img.src = this.paths.url(src)),
		);
	}

	private release() {
		if (this.heldKey) releaseObjectUrl(this.heldKey);
		this.heldKey = null;
	}

	private resize(e: PointerEvent, side: 'left' | 'right') {
		// A picture with a side is a percent of the page around it, not of its own block.
		const container = (this.sided && this.dom.parentElement) || this.dom;
		const started = startResize(e, side, {
			frame: this.frame,
			container,
			preview: (width) => this.size(width === null ? this.css : `${width}%`),
			done: (width) => {
				this.resizing = false;
				this.dom.classList.remove('is-resizing');
				const pos = this.getPos();
				if (width === null || pos === undefined) return;
				// One sized in pixels by its attribute block stays in pixels.
				if (this.node.attrs.width == null && picturePixels(this.node) !== null) setPicturePixels(this.view, pos, (width / 100) * container.getBoundingClientRect().width);
				else setPictureWidth(this.view, pos, width);
			},
		});
		if (!started) return;
		e.stopPropagation();
		this.resizing = true;
		this.dom.classList.add('is-resizing');
	}

	private onCaptionButton = (e: MouseEvent) => {
		e.preventDefault();
		this.caption.start();
	};

	private onCaption = (caption: string | null, join: boolean) => {
		const pos = this.getPos();
		if (pos !== undefined) setPictureCaption(this.view, pos, caption, join);
	};

	private onLeave = (how: 'after' | 'select') => {
		const pos = this.getPos();
		if (pos === undefined) return;
		const { view } = this;
		view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
		if (how === 'after') paragraphAfterSelectedNode(view.state, view.dispatch);
		view.focus();
	};
}
