/**
 * Pictures, clips and video pages: their nodes, uploads (paste, drop, the file picker), the
 * picture's view (resize, caption, its selected look: picture-view.ts), the clip's player, Enter on
 * a selected one, and a double-click that leaves a picture to its lightbox. The page UI dresses the
 * picture with the lightbox and tooltips (ui/views.ts), so this loads without Svelte.
 */
import { Plugin } from 'prosemirror-state';
import type { Extension } from '../../core/extension';
import { paragraphAfterSelectedNode } from './commands';
import { mediaMarkdown } from './markdown';
import { embed, image, inlineImage, inlinePictureView, video } from './schema';
import { filesHandlers, pendingPlugin } from './upload';
import { PictureView } from './picture-view';
import { VideoView } from './view';
import { EmbedView } from './embed-view';
import { togglePlaySelected } from './play-key';
import { sidedPlugin } from './sided';

export * from './paths';
export { paragraphAfterSelectedNode } from './commands';
export { PictureView, type PictureBar, type PictureControl, type PictureDress, type PictureLook } from './picture-view';
export { pictureDOM, inlineImage } from './schema';
export { deletePicture, duplicateBlock, removeBlock, setEmbedCaption, setPictureAlt, setPictureCaption, setPictureLink, setPicturePixels, setPictureWidth } from './attrs';
export { pictureSize, withPixelWidth, type PictureSize } from './align';
export { centerResize, readWidth } from './width';
export { holdObjectUrl, releaseObjectUrl } from './object-urls';
export { ACCEPT, buildMediaPlugins, holdPlace, insertFiles, mediaType, setUploader, upload, type Uploader } from './upload';
export { chooseMedia, hasChooser } from './choose';
export { EmbedView, providerOf, type EmbedBar, type EmbedControl, type EmbedDress, type EmbedLook } from './embed-view';
export { VideoView } from './view';

declare module '../../core/options' {
	interface EditorOptions {
		/** A file that couldn't be kept. */
		onerror: (message: string) => void;
	}
}

// 100, atoms and special blocks: a selected picture's Enter goes before every text block's.
const ATOM = 100;

export const media: Extension = {
	name: 'media',
	markdown: mediaMarkdown,
	requires: ['paragraph'],
	nodes: { image, inline_image: inlineImage, video, embed },
	keys: () => ({
		Enter: { run: paragraphAfterSelectedNode, priority: ATOM },
		'Mod-Enter': { run: paragraphAfterSelectedNode, priority: ATOM },
		// Space on a selected clip or video page plays it (or pauses a clip), as on a focused player.
		Space: { run: togglePlaySelected, priority: ATOM },
	}),
	nodeViews: ({ services }) => ({
		image: (node, view, getPos) => new PictureView(node, view, getPos, services.mediaPaths),
		inline_image: (node) => inlinePictureView(node, services.mediaPaths),
		video: (node) => new VideoView(node, services.mediaPaths, services.playback),
		embed: (node) => new EmbedView(node, services.embeds, services.playback, services.mediaPaths),
	}),
	plugins: () => [
		// 941: the "Saving …" markers, next to the files handler (no events of its own).
		{ plugin: pendingPlugin(), priority: 941 },
		{ plugin: sidedPlugin(), priority: 0 },
		// 990: a double-click on a picture is its lightbox's (the view's own prop before; first among plugins).
		{ plugin: new Plugin({ props: { handleDoubleClickOn: (_view, _pos, node) => node.type.name === 'image' } }), priority: 990 },
	],
	paste: (ctx) => [
		// 940: files go before the menus and every text paste, after the HTML cleaning (960) and picture-only HTML (950).
		{ name: 'files', priority: 940, ...filesHandlers((m) => ctx.options.onerror?.(m)) },
	],
	slashItems: () => [
		{ id: 'image', group: 'Media', icon: 'lucide:image', label: 'Image', hint: '', words: 'image photo screenshot file upload', run: 'pick-image' },
		{ id: 'video', group: 'Media', icon: 'lucide:clapperboard', label: 'Clip', hint: '', words: 'video movie mp4 file upload', run: 'pick-video' },
	],
};
