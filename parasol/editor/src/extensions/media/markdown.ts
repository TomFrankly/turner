/**
 * Pictures, clips and video pages in Markdown, each alone on its line:
 *
 *   picture        `![alt](src)`; `src` is kept exactly (`media/canvas-1.webp`)
 *   clip, player   `![video](src)` (a YouTube, Vimeo or Loom page comes back as a player)
 *   looping clip   `![loop: what it shows](src.mp4)`: plays by itself, muted, over and over
 *   clip's poster  `![video](src.mp4 "Title"){poster=still.jpg width=640 height=480}`: its title,
 *                  the picture shown before it plays and its size (view.ts); each optional
 *   player's title `![video](https://youtu.be/… "Title")`: what its card says before it loads
 *
 * When the picture node declares them, a `caption` is written as the picture's
 * title, `![alt](src "caption")`, and a `width` after it, `![alt](src){width=50%}` (Pandoc's
 * attribute; a percent of the page, as the picture stores it). A schema without them reads both as nothing.
 *
 * The whole attribute block after a picture, `![alt](src){align=right width=300}`, is kept on it as
 * written (`attributes`: markdown/attributes.ts) when the node declares that; align.ts reads the
 * side and a width in pixels out of it for the page. The block is written back as it was, with the
 * picture's own width (a percent) put in once someone resizes it; a picture whose block gives its
 * width in pixels keeps pixels there instead, its height scaled with it.
 *
 * An address is kept as written, whatever it is (a path, `file:///…`, an app's own, a picture's or
 * clip's data): the page shows what the browser can load, and the save writes the line back. Only a
 * script's (`javascript:`) and a `data:` address that isn't a picture, clip or sound make no
 * picture: the line stays as the text it is (in development, with a console warning).
 *
 * A picture alone on its line inside a link, `[![alt](src "caption"){…}](href)`, is the block
 * picture with that `link`, when the picture node declares one; else the line is text, as below.
 *
 * A video page written as a picture, `![](https://youtu.be/…)` (any alt but `loop`, an address
 * that isn't a picture's file), is the player too, its alt kept and written back as it came.
 *
 * A picture anywhere else, inside a line of text or inside a link with more in it
 * (`[![alt](src) and words](href)`), is the inline picture (`inline_image`): read and written as the same `![alt](src "title"){…}`,
 * the link around it as its link mark. Text `!` right before a link is escaped (`\![a](b)`, in the
 * writer), so it never reads back as a picture.
 */
import type { Node, NodeType } from 'prosemirror-model';
import type { MarkdownInlineReader, MarkdownReader, MarkdownRules, MarkdownWriter } from '../../core/markdown';
import { attributeOf, attributesAt, readAttributes, withAttribute } from '../../markdown/attributes';
import { writtenHref, linkAt, linkTitle, manyLines, oneLine, unescape } from '../../markdown/syntax';
import { embedUrl } from './paths';

/** A picture's file (a video page's address never ends in one). */
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
/** A clip's file. */
const CLIP = /\.(mp4|m4v|webm|mov)$/i;

type MediaLine = { alt: string; src: string; title?: string; width?: string; attributes?: string; link?: string };

const LONE_WIDTH = /^\{width=[^\s{}]+\}$/;
/** What a clip's attribute block may say. */
const CLIP_KEYS = new Set(['poster', 'width', 'height']);
const px = (v: string | null) => (v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : null);

/** `![alt](src)` alone on a line, with an attribute block after it or nothing, or null. */
function mediaLine(line: string): MediaLine | null {
	const s = line.trim();
	// A picture inside a link, the whole line: the link is the picture's own (no title of its own).
	if (s.startsWith('[![')) {
		const outer = linkAt(s, 0);
		if (!outer || outer.end !== s.length || outer.title) return null;
		const inner = mediaLine(outer.label);
		return inner && !inner.link && inner.alt !== 'video' && !/^loop\b/.test(inner.alt) ? { ...inner, link: outer.href } : null;
	}
	if (!s.startsWith('![')) return null;
	const link = linkAt(s, 1);
	if (!link) return null;
	const block = link.end === s.length ? null : attributesAt(s, link.end);
	if (link.end !== s.length && block?.end !== s.length) return null;
	// A looping clip has nowhere to keep a block (a lone width is read and dropped, as before): the line stays text.
	if (block && /^loop\b/.test(link.label) && !LONE_WIDTH.test(block.block)) return null;
	// A clip keeps its poster and size; any other block leaves the line text.
	if (block && link.label === 'video' && !LONE_WIDTH.test(block.block) && !readAttributes(block.block).every((a) => CLIP_KEYS.has(a.key))) return null;
	return { alt: manyLines(unescape(link.label)), src: link.href, title: link.title, width: attributeOf(block?.block, 'width') ?? undefined, attributes: block?.block };
}

/** The picture's own attrs that this schema declares (a caption, a width). */
function pictureExtras(image: NodeType, { title, width, attributes, link }: MediaLine): Record<string, unknown> {
	const attrs = image.spec.attrs ?? {};
	const extras: Record<string, unknown> = {};
	const href = writtenHref(link);
	if ('link' in attrs && href) extras.link = href;
	if ('caption' in attrs && title) extras.caption = title;
	// A percent of the page. A bare number (pixels, from elsewhere) can't be turned into one.
	const percent = width && /^\d+(\.\d+)?%$/.test(width) ? Math.min(100, Number(width.slice(0, -1))) : null;
	if ('width' in attrs && percent) extras.width = percent;
	if ('attributes' in attrs && attributes) extras.attributes = attributes;
	return extras;
}

/** A picture, clip or sound held in the page as data. An SVG is drawn in an `img`, which runs no script. */
const DATA_MEDIA = /^data:(?:image|video|audio)\//i;

/** A picture's or clip's address, kept as written; null for a script's and for other `data:` ones. */
const mediaSrc = (raw: string): string | null => (DATA_MEDIA.test(raw.trim()) ? raw.trim() : writtenHref(raw));

/** Says, in development, that a picture's line stayed text for its address (a data address up to its data). */
function keptText(src: string) {
	if (!import.meta.env?.DEV) return;
	console.warn(`[@parasolui/editor/markdown] A picture's address that can't be shown stays text: ${src.trim().split(',')[0]}. A picture takes web addresses, paths, an app's own addresses and picture, clip or sound data.`);
}

function mediaNode(line: MediaLine, md: MarkdownReader): Node | null {
	const { alt, src } = line;
	const { image, video, embed } = md.schema.nodes;
	const kept = mediaSrc(src);
	if (!kept) return null;
	const title = line.title?.trim() || null;
	if (alt === 'video' && embedUrl(kept)) return embed.create({ href: kept, title });
	// A video page written as a picture (`![](https://www.youtube.com/embed/…)`, as some notes apps
	// write one) plays too, and keeps its picture text so it is written back the same.
	if (!/^loop\b/.test(alt) && !PICTURE_FILE.test(kept.split(/[?#]/)[0]) && embedUrl(kept) && 'alt' in (embed.spec.attrs ?? {})) return embed.create({ href: kept, title, alt });
	if (alt === 'video') {
		const poster = attributeOf(line.attributes, 'poster');
		const width = px(attributeOf(line.attributes, 'width'));
		const height = px(attributeOf(line.attributes, 'height'));
		return video.create({ src: kept, title, poster: poster && keptPath(poster), width: width && height ? width : null, height: width && height ? height : null });
	}
	const loop = /^loop(?::\s*(.*))?$/s.exec(alt);
	if (loop && CLIP.test(kept.split(/[?#]/)[0])) return video.create({ src: kept, loop: true, alt: (loop[1] ?? '').trim() });
	return image.create({ src: kept, alt, ...pictureExtras(image, line) });
}

/** ` "Title"` after a link's address, or nothing. */
const titled = (t: unknown) => (typeof t === 'string' && t.trim() ? ` ${linkTitle(t.replace(/\s+/g, ' ').trim())}` : '');

/** A poster's path as kept: a web address or a path of the app's own (no other scheme). */
const keptPath = (p: string) => (/^https?:\/\//i.test(p) || !/^[a-z][a-z0-9+.-]*:/i.test(p) ? p : null);

const alt = (s: unknown) => oneLine(String(s ?? '')).replace(/([\\[\]])/g, '\\$1');

/** A picture: `![alt](src "caption"){width=…}`, the caption and width only when the node has them. */
function writePicture(node: Node, md: MarkdownWriter): string {
	const caption = typeof node.attrs.caption === 'string' ? node.attrs.caption.trim() : '';
	const width = node.attrs.width == null || node.attrs.width === '' ? '' : String(node.attrs.width).replace(/[\s{}]/g, '');
	const title = caption ? ` ${linkTitle(caption)}` : '';
	// Its block as written; the picture's own width goes in when it has one, and a percent it no longer has comes out.
	let block = typeof node.attrs.attributes === 'string' ? node.attrs.attributes.trim() : null;
	if (width) block = withAttribute(block, 'width', `${width}%`, { bare: true });
	else if (/%$/.test(attributeOf(block, 'width') ?? '')) block = withAttribute(block, 'width', null);
	const picture = `![${alt(node.attrs.alt)}](${md.dest(String(node.attrs.src))}${title})${block ?? ''}`;
	return node.attrs.link ? `[${picture}](${md.dest(String(node.attrs.link))})` : picture;
}

/** `![alt](src "title"){…}` inside a line: the inline picture, or null (not a picture, or a schema without one). */
function inlinePicture(s: string, i: number, md: MarkdownInlineReader): { nodes?: Node[]; text?: string; length: number } | null {
	const type = md.schema.nodes.inline_image;
	if (!type || s[i + 1] !== '[') return null;
	const link = md.link(s, i + 1);
	if (!link) return null;
	const src = mediaSrc(link.href);
	if (!src) {
		keptText(link.href);
		return { text: s.slice(i, link.end), length: link.end - i };
	}
	const block = attributesAt(s, link.end);
	const node = type.create({ src, alt: manyLines(unescape(link.label)), title: link.title || null, attributes: block?.block ?? null }, null, md.marks);
	return { nodes: [node], length: (block?.end ?? link.end) - i };
}

/** The inline picture as it was read: `![alt](src "title")` and its attribute block. */
function writeInlinePicture(node: Node, md: MarkdownWriter): string {
	const title = typeof node.attrs.title === 'string' && node.attrs.title ? ` ${linkTitle(node.attrs.title)}` : '';
	const block = typeof node.attrs.attributes === 'string' ? node.attrs.attributes : '';
	return `![${alt(node.attrs.alt)}](${md.dest(String(node.attrs.src))}${title})${block}`;
}

export const mediaMarkdown: MarkdownRules = {
	inline: [{ name: 'inline-picture', start: '!', parse: inlinePicture }],
	blocks: [
		{
			name: 'media',
			// 40: a line that is only a picture; after quotes (50), before footnotes (30).
			priority: 40,
			starts: (lines, at) => !!mediaLine(lines[at]),
			// A paragraph that's only a picture is written unescaped: it reads back as the same (block) picture.
			escape: (line) => line,
			parse(lines, at, md) {
				const line = mediaLine(lines[at])!;
				const node = mediaNode(line, md);
				// An address a picture can't have: the line is text.
				if (!node) return null;
				// A block the picture can't keep (a schema whose picture has no `attributes`) leaves the line text, apart from a lone width.
				// A link only a block picture keeps: otherwise the line is text (an inline picture in a link).
				if (line.link && !(node.type.name === 'image' && node.attrs.link)) return null;
				const kept = !line.attributes || (node.type.name === 'image' && 'attributes' in node.attrs) || (node.type.name === 'video' && 'poster' in node.attrs) || LONE_WIDTH.test(line.attributes);
				return kept ? { node, lines: 1 } : null;
			},
		},
	],
	write: {
		image: writePicture,
		inline_image: writeInlinePicture,
		video: (node, md) => {
			if (node.attrs.loop) return `![loop${node.attrs.alt ? `: ${alt(node.attrs.alt)}` : ''}](${md.dest(String(node.attrs.src))})`;
			const { poster, width, height } = node.attrs;
			let block: string | null = null;
			if (poster) block = withAttribute(block, 'poster', String(poster), { bare: true });
			if (width && height) {
				block = withAttribute(block, 'width', String(width), { bare: true });
				block = withAttribute(block, 'height', String(height), { bare: true });
			}
			return `![video](${md.dest(String(node.attrs.src))}${titled(node.attrs.title)})${block ?? ''}`;
		},
		embed: (node, md) => `![${node.attrs.alt == null ? 'video' : alt(node.attrs.alt)}](${md.dest(String(node.attrs.href))}${titled(node.attrs.title)})`,
	},
};
