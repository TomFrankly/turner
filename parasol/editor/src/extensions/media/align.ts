/**
 * A picture's side and its width in pixels, read out of its Markdown attribute block
 * (`{align=right width=300}`, markdown/attributes.ts): what an imported page says about a picture
 * that the picture's own `width` (a percent of the page, set by resizing) doesn't. `left` and
 * `right` put the picture at that side with the text beside it, as WordPress's Align left and Align
 * right do; `center` is where a picture sits anyway. Pure, so the schema reads it in Node.
 */
import type { Node } from 'prosemirror-model';
import { attributeOf, withAttribute } from '../../markdown/attributes';

export type PictureAlign = 'left' | 'center' | 'right';

/** The side a picture is on, or null (centred). */
export function pictureAlign(node: Node): PictureAlign | null {
	const align = attributeOf(node.attrs.attributes, 'align')?.toLowerCase();
	return align === 'left' || align === 'right' || align === 'center' ? align : null;
}

/** A picture's width in pixels (`width=300` or `width=300px`), or null. A percent is the picture's own `width`. */
export function picturePixels(node: Node): number | null {
	const m = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(attributeOf(node.attrs.attributes, 'width') ?? '');
	const px = m ? Number(m[1]) : 0;
	return px > 0 ? px : null;
}

export type PictureSize = { width: number; height: number };

/**
 * A picture's own size in pixels from its attribute block (`{width=800 height=600}`, as an
 * imported page writes it), or null: what keeps its space before it loads.
 */
export function pictureSize(node: Node): PictureSize | null {
	const px = (key: string) => {
		const m = /^(\d+(?:\.\d+)?)(?:px)?$/.exec(attributeOf(node.attrs.attributes, key) ?? '');
		const n = m ? Number(m[1]) : 0;
		return n > 0 ? n : null;
	};
	const width = px('width');
	const height = px('height');
	return width && height ? { width, height } : null;
}

/**
 * The attribute block with its width set to `px` pixels (as written: `width=300` or `width=300px`)
 * and a height in pixels scaled with it, so a picture sized in pixels stays in pixels when it's
 * resized. The rest of the block stays as written.
 */
export function withPixelWidth(block: string | null | undefined, px: number): string | null {
	const pixels = (key: string) => /^(\d+(?:\.\d+)?)(px)?$/.exec(attributeOf(block, key) ?? '');
	const w = pixels('width');
	const h = pixels('height');
	const width = Math.max(1, Math.round(px));
	let next = withAttribute(block, 'width', `${width}${w?.[2] ?? ''}`, { bare: true });
	if (w && h && Number(w[1]) > 0) next = withAttribute(next, 'height', `${Math.max(1, Math.round((Number(h[1]) * width) / Number(w[1])))}${h[2] ?? ''}`, { bare: true });
	return next;
}
