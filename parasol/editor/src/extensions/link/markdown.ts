/**
 * Links in Markdown: `[text](href)`, and `<https://…>` read as a link to itself. An address is kept
 * as written (`cells.md` stays relative), another app's included (`obsidian://…`: the page draws it
 * with nothing to click); a script's or a `data:` one leaves the text without a link. A title
 * (`[text](href "title")`) is kept and written back. An attribute block right after a link, `[text](href){rel="nofollow"}`, is kept
 * on the mark as written (`attributes`: markdown/attributes.ts) and written back after it. One a
 * space away (`[text](href) {rel="nofollow"}more`, an importer's slip) is read too, and written
 * where it belongs: right after the link, the space after it. A link by reference (`[text][label]`)
 * keeps its label (`ref`), and is written that way while the page still holds the label's line.
 */
import type { Mark } from 'prosemirror-model';
import type { MarkdownRules, MarkdownWriter } from '../../core/markdown';
import { attributesAt } from '../../markdown/attributes';
import { linkTitle, writtenHref } from '../../markdown/syntax';

const AUTO = /^<((?:https?:|mailto:)[^\s<>]+)>/i;

/** `][label]`, for a link read that way while the page still gives its label that address; else null, and the address is written in it. */
function byReference(mark: Mark, md: MarkdownWriter): string | null {
	const ref = mark.attrs.ref ? String(mark.attrs.ref) : null;
	const def = ref && md.reference(ref);
	return def && def.href === mark.attrs.href && (def.title ?? null) === (mark.attrs.title ?? null) ? `][${ref}]${typeof mark.attrs.attributes === 'string' ? mark.attrs.attributes : ''}` : null;
}

export const linkMarkdown: MarkdownRules = {
	inline: [
		{
			name: 'link',
			start: '[',
			parse(s, i, md) {
				const link = md.link(s, i);
				if (!link) return null;
				const href = writtenHref(link.href);
				const type = md.schema.marks.link;
				// The block right after the link, or one space away; a schema whose link has no `attributes` leaves it text.
				const kept = 'attributes' in (type.spec.attrs ?? {});
				const tight = kept && href ? attributesAt(s, link.end) : null;
				const loose = kept && href && !tight && s[link.end] === ' ' ? attributesAt(s, link.end + 1) : null;
				const block = tight ?? loose;
				const nodes = href ? md.wrap(link.label, type.create({ href, ...(block && { attributes: block.block }), ...(link.title && 'title' in (type.spec.attrs ?? {}) && { title: link.title }), ...(link.ref && 'ref' in (type.spec.attrs ?? {}) && { ref: link.ref }) })) : md.inline(link.label, md.marks);
				if (loose) nodes.push(md.schema.text(' ', md.marks));
				return { nodes, length: (block?.end ?? link.end) - i };
			},
		},
		{
			name: 'autolink',
			start: '<',
			parse(s, i, md) {
				const m = AUTO.exec(s.slice(i));
				return m ? { nodes: [md.schema.text(m[1], md.schema.marks.link.create({ href: m[1] }).addToSet(md.marks))], length: m[0].length } : null;
			},
		},
	],
	marks: {
		// 0: a link holds every other mark.
		link: { open: '[', close: (mark, md) => byReference(mark, md) ?? `](${md.dest(String(mark.attrs.href))}${mark.attrs.title ? ` ${linkTitle(String(mark.attrs.title))}` : ''})${typeof mark.attrs.attributes === 'string' ? mark.attrs.attributes : ''}`, rank: 0 },
	},
};
