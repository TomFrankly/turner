/**
 * The boxes drawn behind selected (and dragged) blocks. A block and the selected blocks nested
 * under it are one box at the block's own indent, as in Notion; every other block has its own, and
 * neighbors always keep a sliver of space between them.
 *
 * Nested blocks are siblings in the DOM, any distance apart (a picture's or a heading's margin is
 * between them), so no block's own paint can cover its run without a seam or a double tint. The
 * boxes are elements in a layer beside the editor instead, measured from the blocks they hold
 * (core/rects.ts) after each change and whenever the editor changes size. The layer sits behind the
 * text and carries the tint's strength as its opacity, so even boxes that must cross (a paragraph
 * beside a floated picture) are one even tint.
 */
import type { EditorView } from 'prosemirror-view';
import { blockSet, containerAtPos, isBlockNode, type Container } from '../model/blocks';
import { depthOf } from '../model/depth';
import { drawnBlocks, forgetRects, type DrawnBlock } from './rects';

/** The least space between two boxes, in px. */
export const BOX_GAP = 2;
/** How far a box reaches past its block above and below, in px: a paragraph's, and one that sits as close as list rows do. */
const REACH = 3;
const ROW_REACH = 1;

/** Selected blocks (indices into one container, in order) as the runs drawn as one box: each block with the selected blocks nested under it. */
export function blockRuns(c: Container, indices: readonly number[]): number[][] {
	const runs: number[][] = [];
	for (const i of indices) {
		const run = runs[runs.length - 1];
		if (run && run[run.length - 1] === i - 1 && depthOf(c.node.child(i)) > depthOf(c.node.child(run[0]))) run.push(i);
		else runs.push([i]);
	}
	return runs;
}

/** How far each of two neighbors `gap` px apart may reach toward the other, given how far they'd like to. */
export function sharedReach(mine: number, theirs: number, gap: number): number {
	return mine + theirs + BOX_GAP <= gap ? mine : Math.min(mine, Math.max(-1, (gap - BOX_GAP) / 2));
}

const has = (el: Element, c: string) => el.classList.contains(c);
/** A list row and a page block sit in close runs; a divider's box is already taller than its line, so it gives room back. */
const reachOf = (el: Element) => (has(el, 'flat-list-item') || has(el, 'pm-page') ? ROW_REACH : el.tagName === 'HR' ? -1 : REACH);
/** A picture at a side has the text beside it, not above and below. */
const floats = (el: Element) => (has(el, 'ref-picture') || has(el, 'ref-figure')) && /^(left|right)$/.test(el.getAttribute('data-align') ?? '');

/** The block's reach above and below: the same both ways, whether or not its neighbors are selected. */
function reachAt(list: readonly (DrawnBlock | null)[], i: number): number {
	const { dom, rect } = list[i]!;
	let reach = reachOf(dom);
	if (floats(dom)) return reach;
	for (const dir of [-1, 1]) {
		let j = i + dir;
		while (list[j] === null || (list[j] && floats(list[j]!.dom))) j += dir;
		const near = list[j];
		if (near) reach = Math.min(reach, sharedReach(reachOf(dom), reachOf(near.dom), dir < 0 ? rect.top - near.rect.bottom : near.rect.top - rect.bottom));
	}
	return reach;
}

type Rect = { top: number; bottom: number; left: number; right: number };

/** One run's box: round every block in it, from its first block's reach above to its last one's below. */
function runBox(list: readonly (DrawnBlock | null)[], run: readonly number[]): Rect | null {
	const drawn = run.filter((i) => list[i]);
	if (!drawn.length) return null;
	const out = { top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity };
	for (const i of drawn) {
		const { dom, rect } = list[i]!;
		// A clip is drawn wider than the text by its rim.
		const rim = has(dom, 'ref-media') ? Math.min(0, parseFloat(getComputedStyle(dom).marginLeft) || 0) : 0;
		out.top = Math.min(out.top, rect.top);
		out.bottom = Math.max(out.bottom, rect.bottom);
		out.left = Math.min(out.left, rect.left - rim);
		out.right = Math.max(out.right, rect.right + rim);
	}
	out.top -= reachAt(list, drawn[0]);
	out.bottom += reachAt(list, drawn[drawn.length - 1]);
	return out;
}

class BlockBoxes {
	private sets = new Map<string, readonly number[]>();
	private layer: HTMLDivElement | null = null;
	private observer: ResizeObserver | null = null;
	/** The boxes around the editor that cut off or scroll what reaches past them. */
	private clips: Element[] = [];
	private queued = false;

	constructor(private view: EditorView) {}

	show(who: string, positions: readonly number[]): void {
		if (positions.length) this.sets.set(who, positions);
		else if (!this.sets.delete(who)) return;
		if (!this.sets.size) return this.clear();
		if (this.queued) return;
		this.queued = true;
		// Once the change is wholly drawn (the gap classes too, core/gaps.ts), and before the next frame.
		queueMicrotask(() => {
			this.queued = false;
			this.draw();
		});
	}

	private clear(): void {
		this.observer?.disconnect();
		this.observer = null;
		this.layer?.parentElement?.classList.remove('pm-has-boxes');
		this.layer?.remove();
		this.layer = null;
	}

	private open(): HTMLDivElement {
		const host = this.view.dom.parentElement!;
		this.clips = [];
		for (let el: Element | null = host; el && el !== document.body && el !== document.documentElement; el = el.parentElement) if (getComputedStyle(el).overflowX !== 'visible') this.clips.push(el);
		const layer = document.createElement('div');
		layer.className = 'pm-block-boxes';
		layer.setAttribute('aria-hidden', 'true');
		host.classList.add('pm-has-boxes');
		host.append(layer);
		if (typeof ResizeObserver === 'function') {
			this.observer = new ResizeObserver(() => {
				forgetRects(this.view);
				this.draw();
			});
			this.observer.observe(this.view.dom);
		}
		return (this.layer = layer);
	}

	/** How far a box may reach past the editor's sides before something cuts it off, or it makes the page scroll sideways. */
	private room(): number {
		const own = this.view.dom.getBoundingClientRect();
		let left = 0;
		let right = document.documentElement.clientWidth;
		for (const el of this.clips) {
			const r = el.getBoundingClientRect();
			left = Math.max(left, r.left + el.clientLeft);
			right = Math.min(right, r.left + el.clientLeft + el.clientWidth);
		}
		return Math.max(0, Math.min(own.left - left, right - own.right));
	}

	private rects(): Rect[] {
		const { doc } = this.view.state;
		// By container: a dragged block may be in another one than the selected blocks.
		const groups = new Map<number, Set<number>>();
		for (const pos of new Set([...this.sets.values()].flat())) {
			if (pos >= doc.content.size) continue;
			const { start } = containerAtPos(doc, pos);
			if (!groups.has(start)) groups.set(start, new Set());
			groups.get(start)!.add(pos);
		}
		return [...groups.values()].flatMap((positions) => {
			const set = blockSet(doc, positions);
			if (!set) return [];
			const list = drawnBlocks(this.view, set.container);
			const blocks = set.indices.filter((i) => isBlockNode(set.container.node.child(i)));
			return blockRuns(set.container, blocks).flatMap((run): Rect[] => {
				const box = runBox(list, run);
				return box ? [box] : [];
			});
		});
	}

	private draw(): void {
		if (!this.sets.size || this.view.isDestroyed || !this.view.dom.parentElement) return;
		const layer = this.layer ?? this.open();
		// Measured first, written after: one layout.
		const rects = this.rects();
		const origin = layer.getBoundingClientRect();
		layer.style.setProperty('--pm-box-room', `${this.room()}px`);
		while (layer.children.length > rects.length) layer.lastElementChild!.remove();
		rects.forEach((r, i) => {
			const box = (layer.children[i] ?? layer.appendChild(document.createElement('div'))) as HTMLElement;
			box.style.top = `${r.top - origin.top}px`;
			box.style.left = `${r.left - origin.left}px`;
			box.style.width = `${r.right - r.left}px`;
			box.style.height = `${Math.max(0, r.bottom - r.top)}px`;
		});
	}
}

const boxes = new WeakMap<EditorView, BlockBoxes>();

/**
 * Draws the boxes of the blocks at these positions (block starts), beside the ones others show
 * under another name: a block two of them name has one box. None takes `who`'s away.
 */
export function showBoxes(view: EditorView, who: string, positions: readonly number[]): void {
	let b = boxes.get(view);
	if (!b) {
		if (!positions.length) return;
		boxes.set(view, (b = new BlockBoxes(view)));
	}
	b.show(who, positions);
}
