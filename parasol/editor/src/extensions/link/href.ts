/**
 * Which link addresses are kept. Three policies:
 *  - `safeHref`, for an address someone types or pastes as a link (the format bar, `[text](url) `,
 *    a pasted URL): web, mail, phone and in-page ones; `example.com` becomes `https://example.com`,
 *    `localhost:5173/x` is a web address and `name@x.com` a mail one.
 *  - `keptHref`, for what a link already there goes to (its `href` on the page): as written, so
 *    `cells.md` stays relative; null for a scheme a page can't follow (`obsidian:`, `file:`).
 *  - `writtenHref`, for the address a link keeps (Markdown, pasted and imported HTML): any but a
 *    script's or a `data:` one, so an app's own link is written back though a click can't follow it.
 * No DOM or Svelte: the schema, Markdown and a static site build use it in Node.
 */
import { keptHref, writtenHref } from '../../markdown/syntax';

export { keptHref, writtenHref };

/** Links that are safe to keep: web, mail, phone and in-page ones. `javascript:` and the rest stay text. */
export function safeHref(raw: string | null | undefined): string | null {
	const href = keptHref(raw);
	if (!href) return null;
	if (/^(https?:|mailto:|tel:|sms:|\/|#)/i.test(href)) return href;
	// An address typed without its start (the bar's link field): `name@example.com` is mail,
	// `example.com` and `localhost:5173/x` (a host and port, not a scheme) are web pages.
	if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(href)) return `mailto:${href}`;
	if (/^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(href)) return null;
	return `https://${href}`;
}
