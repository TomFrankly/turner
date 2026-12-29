/**
 * A video page (YouTube, Vimeo, Loom, an app's own player) in an editor.
 *
 * When the app describes its embeds' cards (`Embeds.card`), each shows a card first: the poster, a
 * play button, the title and who serves it, in the player's 16:9 box, so nothing moves when the
 * player comes. The player (its iframe, often hundreds of KB of script and timers of its own) is
 * made only when the card is clicked or played from the keyboard, and then starts playing. With
 * `Playback.loadEmbedsNearby` a card also loads its player, without playing, once it comes near the
 * screen and the browser is idle; with `Playback.pauseOffscreen` a player two screens away is told
 * to pause (YouTube's iframe API, which players like it answer); with `Playback.unloadEmbedsAfter` a
 * player that has been far off screen that long goes back to its card, and starts where it was when
 * it loads again.
 *
 * Without `Embeds.card` the block is the player's iframe, `loading="lazy"`, as it always was.
 *
 * Read against AFFiNE BlockSuite's embed blocks (embed-youtube-block.ts): the card's parts (poster,
 * title, provider) and its title kept on the block rather than fetched each time it's drawn come
 * from there. BlockSuite keeps its iframe loaded behind the card; this makes it only on intent.
 */
import type { Node } from 'prosemirror-model';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView, NodeView } from 'prosemirror-view';
import type { EmbedCard, Embeds, MediaPaths, Playback } from '../../core/services';
import { duplicateBlock, removeBlock, setEmbedCaption } from './attrs';
import { Caption } from './caption';
import { paragraphAfterSelectedNode } from './commands';
import { FAR, NEAR, playIcon, watchNear, whenIdle } from './playback';

/** What a video page's bar shows. */
export type EmbedLook = {
	/** Its page's address (what Open and Copy link use). */
	href: string;
	/** Who serves it ("YouTube"), or ''. */
	provider: string;
	/** It has a caption (or one is being typed), so the bar doesn't offer one. */
	caption: boolean;
	/** The page can be changed (not read-only). */
	editable: boolean;
};

/** What a video page's bar can do to it. */
export type EmbedControl = {
	look(): EmbedLook;
	/** Opens the caption field under the player. */
	caption(): void;
	/** Puts a copy of it right after it. */
	duplicate(): void;
	/** Takes it out of the page. */
	remove(): void;
};

/** A drawn bar. */
export type EmbedBar = { update(look: EmbedLook): void; destroy(): void };

/**
 * How the page UI dresses a video page: its bar, drawn into the block (its top-right corner, marked
 * `data-embed-bar` so its events stay its own), and told what the block is now on every change.
 * With a dress, the block also has a caption under its player, kept as its title.
 */
export type EmbedDress = {
	view: EditorView;
	getPos: () => number | undefined;
	bar?: (el: HTMLElement, control: EmbedControl) => EmbedBar;
};

/** Who serves a player, by its link: the names the services use for themselves. */
export function providerOf(href: string): string {
	let host = '';
	try {
		host = new URL(href).hostname.replace(/^(www|m)\./, '');
	} catch {
		return '';
	}
	if (host === 'youtu.be' || host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) return 'YouTube';
	if (host.endsWith('vimeo.com')) return 'Vimeo';
	if (host.endsWith('loom.com')) return 'Loom';
	return host;
}

/** The player's address with these settings added (or changed). */
export function withParams(src: string, params: Record<string, string | number | null>): string {
	let url: URL;
	try {
		url = new URL(src, typeof location === 'undefined' ? 'http://localhost/' : location.href);
	} catch {
		return src;
	}
	for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));
	return url.href;
}

const ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media';

/**
 * The video's own title, kept on the block as its picture text (`![Title](href)`) so it isn't looked
 * up again each time the block is drawn; '' when it has none (no text, or the plain `video`).
 */
export function embedTitle(node: Node): string {
	const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt.trim() : '';
	return alt.toLowerCase() === 'video' ? '' : alt;
}

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

export class EmbedView implements NodeView {
	dom: HTMLElement;
	/** The player, once loaded. */
	iframe: HTMLIFrameElement | null = null;
	private card: HTMLButtonElement | null = null;
	private stops: (() => void)[] = [];
	private unloadTimer: ReturnType<typeof setTimeout> | null = null;
	private cancelIdle: (() => void) | null = null;
	/** Where the player was, in seconds, as it last said. */
	private at = 0;
	private onMessage: ((e: MessageEvent) => void) | null = null;
	private caption: Caption | null = null;
	private bar: EmbedBar | null = null;
	/** The video's own title (its picture text, else the app's), or ''. */
	private name = '';

	constructor(
		private node: Node,
		private embeds: Embeds,
		private playback: Playback = {},
		paths?: MediaPaths,
		private dress?: EmbedDress,
	) {
		const href = String(node.attrs.href);
		const player = embeds.player(href);
		this.dom = document.createElement('div');
		this.dom.className = 'ref-media ref-embed';
		this.dom.setAttribute('data-embed', player ? href : '');
		if (node.attrs.title) this.dom.setAttribute('data-title', String(node.attrs.title));
		// The card's title: the one kept on the block, then the app's. The block's title is its caption
		// once the page UI shows one, so the card says it only where there is no caption.
		const info: EmbedCard = (player && embeds.card?.(href)) || {};
		this.name = embedTitle(node) || info.title?.trim() || (!dress && typeof node.attrs.title === 'string' ? node.attrs.title : '');
		if (dress) this.dressUp(dress);
		if (!embeds.card || !player) {
			// As it always was: the player, loaded lazily by the browser.
			this.dom.prepend(this.frame(player ?? 'about:blank'));
			return;
		}
		const title = this.name || 'Video';
		const provider = info.provider ?? providerOf(href);
		const card = (this.card = document.createElement('button'));
		card.type = 'button';
		card.className = 'ref-embed-card';
		// The name holds the card's text in order ("Title Provider"), as a label must (WCAG 2.5.3).
		card.setAttribute('aria-label', provider ? `Play ${title}, ${provider}` : `Play ${title}`);
		if (info.poster) {
			const img = document.createElement('img');
			img.className = 'ref-embed-still';
			img.alt = '';
			img.setAttribute('loading', 'lazy');
			img.setAttribute('decoding', 'async');
			img.referrerPolicy = 'no-referrer';
			img.src = /^(data:|blob:|\/(?!\/))/.test(info.poster) || !paths ? info.poster : paths.url(info.poster);
			card.append(img);
		}
		const caption = document.createElement('span');
		caption.className = 'ref-embed-caption';
		const t = document.createElement('span');
		t.className = 'ref-embed-title';
		t.textContent = title;
		caption.append(t);
		if (provider) {
			const p = document.createElement('span');
			p.className = 'ref-embed-provider';
			p.textContent = provider;
			// A space between them, so the card's text reads "Title Provider", as its name does.
			caption.append(' ', p);
		}
		card.append(playIcon(), caption);
		card.addEventListener('click', (e) => {
			e.preventDefault();
			this.load(true);
		});
		this.dom.prepend(card);
		if (playback.loadEmbedsNearby) {
			this.stops.push(
				watchNear(this.dom, NEAR, (near) => {
					this.cancelIdle?.();
					this.cancelIdle = near && !this.iframe ? whenIdle(() => this.load(false)) : null;
				}),
			);
		}
		const after = playback.unloadEmbedsAfter;
		const unloads = after != null && after >= 0;
		if (unloads || playback.pauseOffscreen) {
			this.stops.push(
				watchNear(this.dom, FAR, (near) => {
					if (this.unloadTimer) clearTimeout(this.unloadTimer);
					this.unloadTimer = null;
					if (near || !this.iframe) return;
					// Paused once it's two screens away, as a clip is (the player's own pause command).
					if (playback.pauseOffscreen) this.command('pauseVideo');
					if (unloads) this.unloadTimer = setTimeout(() => this.unload(), after);
				}),
			);
		}
	}

	private frame(src: string): HTMLIFrameElement {
		const f = document.createElement('iframe');
		f.src = src;
		f.setAttribute('loading', 'lazy');
		f.setAttribute('allow', ALLOW);
		f.setAttribute('allowfullscreen', '');
		f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
		const name = this.name || (typeof this.node.attrs.title === 'string' ? this.node.attrs.title : '');
		if (name) f.setAttribute('aria-label', name);
		return f;
	}

	/** Makes the player in the card's place; `play` starts it (a click or the keyboard asked). */
	load(play: boolean) {
		this.cancelIdle?.();
		this.cancelIdle = null;
		if (this.iframe || !this.card) return;
		const player = this.embeds.player(String(this.node.attrs.href));
		if (!player) return;
		// The player is talked to (where it is, pause) when it may be unloaded or paused out of view.
		const keep = this.playback.unloadEmbedsAfter != null || !!this.playback.pauseOffscreen;
		const src = withParams(player, { autoplay: play ? 1 : null, start: this.at >= 1 ? Math.floor(this.at) : null, enablejsapi: keep ? 1 : null });
		const f = (this.iframe = this.frame(src));
		f.removeAttribute('loading');
		const focused = this.card === document.activeElement;
		this.card.replaceWith(f);
		if (focused || play) f.focus();
		if (keep) this.listen(f);
	}

	/**
	 * Hears where the player is: YouTube's iframe API (and players that speak it) answers a
	 * `listening` message with `infoDelivery` messages carrying `currentTime`.
	 */
	private listen(f: HTMLIFrameElement) {
		this.onMessage = (e) => {
			if (e.source !== f.contentWindow) return;
			let data: unknown = e.data;
			if (typeof data === 'string') {
				try {
					data = JSON.parse(data);
				} catch {
					return;
				}
			}
			const t = (data as { info?: { currentTime?: unknown } } | null)?.info?.currentTime;
			if (typeof t === 'number' && Number.isFinite(t)) this.at = t;
		};
		window.addEventListener('message', this.onMessage);
		f.addEventListener('load', () => f.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'));
	}

	/** A command to the player, as YouTube's iframe API takes them (`pauseVideo`, `playVideo`). */
	private command(func: string) {
		this.iframe?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: '' }), '*');
	}

	/** Back to the card: the player and everything it runs are let go. */
	unload() {
		this.unloadTimer = null;
		const f = this.iframe;
		if (!f || !this.card) return;
		if (this.onMessage) window.removeEventListener('message', this.onMessage);
		this.onMessage = null;
		f.replaceWith(this.card);
		f.src = 'about:blank';
		this.iframe = null;
	}
	/** The caption under the player (kept as its title) and the page UI's bar. */
	private dressUp({ view, getPos, bar }: EmbedDress) {
		this.dom.contentEditable = 'false';
		const caption = (this.caption = new Caption({
			change: (text, join) => {
				const pos = getPos();
				if (pos !== undefined && view.editable) setEmbedCaption(view, pos, text, join);
			},
			leave: (how) => {
				const pos = getPos();
				if (pos === undefined) return;
				view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
				if (how === 'after') paragraphAfterSelectedNode(view.state, view.dispatch);
				view.focus();
			},
		}));
		caption.show(this.captionOf(this.node));
		this.dom.append(caption.dom);
		if (!bar) return;
		this.bar = bar(this.dom, {
			look: () => this.look(),
			caption: () => {
				caption.start();
				this.bar?.update(this.look());
			},
			duplicate: () => {
				const pos = getPos();
				if (pos !== undefined && view.editable) duplicateBlock(view, pos);
			},
			remove: () => {
				const pos = getPos();
				if (pos !== undefined && view.editable) removeBlock(view, pos, 'Delete');
			},
		});
		this.dom.addEventListener('pointerenter', this.onEnter);
		this.dom.addEventListener('focusin', this.onEnter);
	}

	private look(): EmbedLook {
		const href = String(this.node.attrs.href);
		return { href, provider: this.embeds.card?.(href)?.provider ?? providerOf(href), caption: !!this.caption && (!!this.captionOf(this.node) || !this.caption.dom.hidden), editable: !!this.dress?.view.editable };
	}
	private onEnter = () => this.bar?.update(this.look());
	/**
	 * The caption under the player: the block's title, unless it only repeats the video's own title
	 * (as a page written before captions keeps it), which the card already shows.
	 */
	private captionOf(node: Node): string | null {
		const title = typeof node.attrs.title === 'string' ? node.attrs.title : '';
		return title && !(this.name && same(title, this.name)) ? title : null;
	}

	/** A new caption (its title) keeps the player as it is, and so does being selected or marked; another address draws it anew. */
	update(node: Node) {
		if (node.eq(this.node)) {
			this.node = node;
			return true;
		}
		if (node.type !== this.node.type || node.attrs.href !== this.node.attrs.href || node.attrs.alt !== this.node.attrs.alt || !this.dress) return false;
		this.node = node;
		if (node.attrs.title) this.dom.setAttribute('data-title', String(node.attrs.title));
		else this.dom.removeAttribute('data-title');
		this.caption?.show(this.captionOf(node));
		this.bar?.update(this.look());
		return true;
	}
	stopEvent(event: Event) {
		if (event.type.startsWith('drag') || event.type === 'drop') return false;
		const t = event.target as Element | null;
		if (!t) return false;
		if (this.caption?.dom.contains(t) || (!!this.bar && !!t.closest?.('[data-embed-bar]'))) return true;
		return !!this.card && this.card.contains(t);
	}
	ignoreMutation() {
		return true;
	}
	destroy() {
		this.bar?.destroy();
		this.caption?.destroy();
		this.dom.removeEventListener('pointerenter', this.onEnter);
		this.dom.removeEventListener('focusin', this.onEnter);
		for (const stop of this.stops) stop();
		this.stops = [];
		this.cancelIdle?.();
		if (this.unloadTimer) clearTimeout(this.unloadTimer);
		if (this.onMessage) window.removeEventListener('message', this.onMessage);
		this.onMessage = null;
		this.iframe = null;
	}
}
