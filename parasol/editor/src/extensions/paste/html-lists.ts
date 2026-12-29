/**
 * Lists pasted from other apps, read for their real depth and boxes before the schema sees them.
 * The schema's `li` rule takes depth from how the lists nest, which is right for a web page but
 * not for apps that write flat lists and say the depth another way:
 *   Google Docs   `<li aria-level="2">`, a checklist's `aria-checked`
 *   Slack         `data-stringify-indent` on the row, `data-indent` on the list
 *   Notion        nested lists; a to-do's `checkbox-on` box (or `[x] ` before its text)
 *   Word          paragraphs with `mso-list: … level2`, the marker in an `mso-list: Ignore` span
 *   any           `data-indent-level`, `data-depth`, `[role=listitem]` with a left margin
 * Each row becomes the editor's own row (`div[data-flat-list-item]`, which the schema reads as
 * it is), with its kind, depth and box, and its text unwrapped from the paragraphs inside it.
 *
 * Depth comes from aria-level, data-indent-level or margin steps of 18px, and the checked state is
 * read too; the app fixtures are in paste.test.ts.
 */
import type { PasteHandler } from '../../core/extension';

type Row = { el: Element; kind: string; depth: number; checked: boolean };

const BOX = 'input[type="checkbox"], [role="checkbox"], [aria-checked], [data-checked], .checkbox';
const num = (v: string | null | undefined) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** The row's depth from what the app wrote, or null when it said nothing. */
function depthHint(el: Element): number | null {
	const direct = num(el.getAttribute('data-indent-level')) ?? num(el.getAttribute('data-depth')) ?? num(el.getAttribute('data-stringify-indent')) ?? num(el.closest('[data-indent]')?.getAttribute('data-indent'));
	if (direct !== null) return Math.max(0, direct);
	const aria = num(el.getAttribute('aria-level'));
	if (aria !== null) return Math.max(0, aria - 1);
	const mso = /mso-list:[^;"]*level(\d+)/i.exec(el.getAttribute('style') ?? '');
	if (mso) return Math.max(0, Number(mso[1]) - 1);
	const margin = /margin-left:\s*(\d+(?:\.\d+)?)px/i.exec(el.getAttribute('style') ?? '');
	if (margin && el.matches('[role="listitem"]')) return Math.round(Number(margin[1]) / 18);
	return null;
}

/** Whether a row's box (if it has one) is ticked; null when it has none. */
function boxOf(el: Element): boolean | null {
	const box = el.matches(BOX) ? el : el.querySelector(`:scope > ${BOX.split(', ').join(', :scope > ')}, :scope > * > input[type="checkbox"]`);
	if (box) {
		const v = (box.getAttribute('aria-checked') ?? box.getAttribute('data-checked') ?? '').toLowerCase();
		return v === 'true' || v === 'checked' || box.hasAttribute('checked') || box.classList.contains('checkbox-on');
	}
	if (/^\s*\[[ xX]\]\s/.test(el.textContent ?? '') && el.matches('li')) return /^\s*\[[xX]\]/.test(el.textContent ?? '');
	return null;
}

/** How many lists hold the element, up to `top`. */
function nesting(el: Element, top: Element): number {
	let n = 0;
	for (let up = el.parentElement; up && up !== top.parentElement; up = up.parentElement) if (up.matches('ul, ol')) n++;
	return Math.max(0, n - 1);
}

/** The row's own inline HTML: nested lists, boxes and Word's markers out; paragraphs unwrapped, a line apart. */
function rowHtml(el: Element): string {
	const copy = el.cloneNode(true) as Element;
	copy.querySelectorAll(':scope > ul, :scope > ol, input[type="checkbox"], [role="checkbox"]:not(li), .checkbox, [style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]').forEach((n) => n.remove());
	const parts: string[] = [];
	let inline = '';
	for (const child of [...copy.childNodes]) {
		if (child.nodeType === 1 && /^(P|DIV|H[1-6])$/.test((child as Element).tagName)) {
			if (inline.trim()) parts.push(inline);
			inline = '';
			parts.push((child as Element).innerHTML);
		} else inline += child.nodeType === 1 ? (child as Element).outerHTML : (child.textContent ?? '').replace(/[<>&]/g, (c) => `&#${c.charCodeAt(0)};`);
	}
	if (inline.trim()) parts.push(inline);
	return parts.join('<br>').replace(/^\s*\[[ xX]\]\s+/, '').replace(/^\s+/, '');
}

function rowDiv(doc: Document, row: Row): Element {
	const div = doc.createElement('div');
	div.setAttribute('data-flat-list-item', 'true');
	div.setAttribute('data-kind', row.kind);
	div.setAttribute('data-depth', String(row.depth));
	div.setAttribute('data-checked', String(row.checked));
	div.innerHTML = rowHtml(row.el);
	return div;
}

/** A list, top level, as rows; null when nothing in it needs this (the schema's own rule reads it right). */
function listRows(list: Element): Row[] | null {
	const items = [...list.querySelectorAll('li')];
	if (!items.some((li) => depthHint(li) !== null || boxOf(li) !== null)) return null;
	return items.map((li) => {
		const checked = boxOf(li);
		return { el: li, kind: checked !== null ? 'todo' : li.parentElement?.matches('ol') ? 'ordered' : 'bullet', depth: depthHint(li) ?? nesting(li, list), checked: !!checked };
	});
}

/** Word's list paragraphs (and other rows outside lists), each a row. */
function looseRow(el: Element): Row | null {
	const depth = depthHint(el);
	if (depth === null) return null;
	const marker = el.querySelector('[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]')?.textContent?.trim() ?? '';
	const checked = boxOf(el);
	return { el, kind: checked !== null ? 'todo' : /^(\d+|[a-z]|[ivx]+)[.)]$/i.test(marker) ? 'ordered' : 'bullet', depth, checked: !!checked };
}

/** The HTML with every list whose depth or boxes the app wrote its own way as the editor's rows. */
export function normalizeListHtml(html: string): string {
	if (!/<li\b|mso-list|role="listitem"|data-indent-level|aria-level/i.test(html)) return html;
	const doc = document.implementation.createHTMLDocument('');
	doc.body.innerHTML = html;
	for (const list of [...doc.body.querySelectorAll('ul, ol')]) {
		if (!list.isConnected || list.parentElement?.closest('ul, ol')) continue;
		const rows = listRows(list);
		if (rows) list.replaceWith(...rows.map((r) => rowDiv(doc, r)));
	}
	for (const el of [...doc.body.querySelectorAll('p[style*="mso-list" i], [role="listitem"]:not(li), [data-indent-level]:not(li)')]) {
		const row = el.isConnected ? looseRow(el) : null;
		if (row) el.replaceWith(rowDiv(doc, row));
	}
	return doc.body.innerHTML;
}

/** After the cleanup (960), before anything reads the HTML. */
export const listHtml: PasteHandler = { name: 'html-lists', priority: 955, transformPastedHTML: normalizeListHtml };
