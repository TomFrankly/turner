/**
 * Searching the app's own things from the link field (PageEditor's `linkSearch`): the field is the
 * search box, as WordPress's and Notion's are. The app answers a query with suggestions; a pasted
 * address is a query too, so the app can say which of its things lives there (`match`).
 *
 * No DOM or Svelte: the field (ui/LinkField.svelte) draws what these say.
 */

/** One thing a link can point at, from the app's `linkSearch`. */
export type LinkSuggestion = {
	/** What the link stores: `/my-post/`, `/go/tool/`, `https://…`. */
	href: string
	/** Its name: the row's text, and what the field shows under an existing link to it. */
	title: string
	/** A second line: its address, its status, where an old address now leads. */
	subtitle?: string
	/** What it is, shown at the row's end: "Post", "Page", "Link". */
	kind?: string
	/** A Lucide icon name (`lucide:file-text`). */
	icon?: string
	/** The heading it sits under ("Pages", "Links"). Rows of one group come together, in the order given. */
	group?: string
	/** The query is this thing's own address (a pasted URL, its slug, an old address of it). */
	match?: boolean
}

/**
 * The app's search for the link field: called as the field is typed in (after a pause), at once
 * on a paste, and with the address of a link opened for editing. `signal` aborts when a newer
 * query replaces this one.
 */
export type LinkSearch = (query: string, signal: AbortSignal) => Promise<LinkSuggestion[]>

/**
 * Whether what's typed reads as an address rather than words to search for: a web address (with
 * or without its scheme), a path, an in-page anchor, a query, a mail address or `mailto:`. The
 * field's first row is then "Link to …" it, as typed.
 */
export function looksLikeAddress(text: string): boolean {
	const t = text.trim()
	if (!t || /\s/.test(t)) return false
	if (/^(https?:\/\/|mailto:|tel:|\/|#|\?)/i.test(t)) return true
	if (/^[^@/:]+@[^@/:]+\.[a-z]{2,}$/i.test(t)) return true
	// A host: `example.com`, `example.com/x`, `localhost:5173/x`.
	return /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(t) || /^localhost(:\d+)?([/?#].*)?$/i.test(t)
}

/** The icon for the "Link to …" row: mail, an anchor, a path on this site, or the web. */
export function addressIcon(text: string): string {
	const t = text.trim()
	if (/^mailto:/i.test(t) || /^[^@/:\s]+@/.test(t)) return 'lucide:mail'
	if (t.startsWith('#')) return 'lucide:hash'
	if (t.startsWith('/') || t.startsWith('?')) return 'lucide:link'
	return 'lucide:globe'
}

/** The suggestions in their groups, each row with its place in the whole list after `offset` rows. */
export function groupSuggestions(items: LinkSuggestion[], offset = 0): { name: string | null; rows: { item: LinkSuggestion; index: number }[] }[] {
	const out: { name: string | null; rows: { item: LinkSuggestion; index: number }[] }[] = []
	const order: (string | null)[] = []
	for (const item of items) {
		const name = item.group ?? null
		if (!order.includes(name)) order.push(name)
	}
	let index = offset
	for (const name of order) {
		const rows = items.filter((i) => (i.group ?? null) === name).map((item) => ({ item, index: index++ }))
		out.push({ name, rows })
	}
	return out
}

/** The suggestion the app says lives at `href`: the first one marked `match`, or one whose address is exactly it. */
export function matchFor(href: string, items: LinkSuggestion[]): LinkSuggestion | null {
	const h = href.trim()
	return items.find((i) => i.match) ?? items.find((i) => i.href === h) ?? null
}
