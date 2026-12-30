/**
 * Finding things by name in a list on this device (an icon set, emoji, a source's own list), with a
 * fuzzy tier of its own in place of Fuse.js. Each name has
 * words (its own, split on - _ and spaces, and more from its list: an icon's aliases, an emoji's
 * keywords). In order:
 *   1. names that start with the query ("home" → home, home-2), shortest first
 *   2. names where every query word starts one of the name's words ("arrow up" → arrow-big-up)
 *   3. other words where every query word is a whole word or a form of one ("bin" → trash)
 *   4. other words that only start with the query words
 *   5. fuzzy: every query word is in one of the words with letters left out ("hse" → house) or
 *      one letter wrong, missing, extra or swapped ("hosue" → house); closest first
 * `tags` (a group's name: "Food & Drink") count only as whole words, so "smi" doesn't bring in
 * every smiley's group, and never fuzzily.
 */

const WORD_SPLIT = /[\s\-_.,;:!?'"()[\]{}]+/

export const wordsOf = (text: string): string[] =>
	text
		.toLowerCase()
		.split(WORD_SPLIT)
		.filter((word) => word.length > 0)

/** A word without its ending, so forms of it meet: smile, smiles, smiled, smiling are all "smil". */
export function stem(word: string): string {
	for (const end of ['ing', 'ed', 'es', 's', 'e']) if (word.endsWith(end) && word.length - end.length >= 3) return word.slice(0, -end.length)
	return word
}

/** Whether `word` is `q` or a form of it (`qStem` is `q`'s stem). A stem starts its word, so most words aren't stemmed to know. */
const isForm = (word: string, q: string, qStem: string) => word === q || (word.startsWith(qStem) && stem(word) === qStem)

/**
 * How far `word` is from holding `q` loosely, or -1 when it doesn't: 0-ish when `q`'s letters are
 * in it in order and close together, more as they spread out; 2 for a one-letter slip in a word
 * of four letters or more.
 */
export function fuzzyCost(q: string, word: string): number {
	if (q.length < 2) return -1
	// In order, with letters left out: the first letter must start the word or follow closely.
	let at = word.indexOf(q[0])
	if (at >= 0 && at <= 1) {
		let gaps = 0
		let i = at + 1
		for (let k = 1; k < q.length && i <= word.length; k++) {
			const next = word.indexOf(q[k], i)
			if (next < 0) {
				i = -1
				break
			}
			gaps += next - i
			i = next + 1
		}
		if (i > 0 && gaps <= Math.max(2, q.length)) return at + gaps / q.length
	}
	// One letter wrong, missing, extra or two swapped (Damerau), for longer words.
	if (q.length >= 4 && Math.abs(word.length - q.length) <= 1 && oneSlip(q, word)) return 2
	return -1
}

/** Whether `a` becomes `b` with one change: a letter replaced, added, dropped, or two neighbours swapped. */
function oneSlip(a: string, b: string): boolean {
	if (a === b) return true
	let i = 0
	while (i < a.length && i < b.length && a[i] === b[i]) i++
	if (a.length === b.length) {
		if (a.slice(i + 1) === b.slice(i + 1)) return true
		return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
	}
	return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

/** One name and the other words it's found by. */
export type Named = { name: string; words?: readonly string[]; tags?: readonly string[] }

/** The names that match `query`, best first; all of them, in order, for an empty query. */
export function searchNames<T extends Named>(items: readonly T[], query: string, limit = Infinity): T[] {
	const q = wordsOf(query)
	if (!q.length) return items.slice(0, limit)
	const joined = q.join('-')
	const stems = q.map(stem)
	const tiers: T[][] = [[], [], [], []]
	const loose: { item: T; cost: number }[] = []
	for (const item of items) {
		if (item.name.toLowerCase().startsWith(joined)) {
			tiers[0].push(item)
			continue
		}
		const own = wordsOf(item.name)
		if (q.every((w) => own.some((o) => o.startsWith(w)))) {
			tiers[1].push(item)
			continue
		}
		const all = item.words?.length ? [...own, ...item.words] : own
		const tags = item.tags ?? []
		let whole = 0
		const every = q.every((w, i) => {
			let starts = false
			for (const o of all) {
				if (isForm(o, w, stems[i])) {
					whole++
					return true
				}
				if (o.startsWith(w)) starts = true
			}
			for (const o of tags) {
				if (isForm(o, w, stems[i])) {
					whole++
					return true
				}
			}
			return starts
		})
		if (every) {
			tiers[whole ? 2 : 3].push(item)
			continue
		}
		let cost = 0
		const near = q.every((w) => {
			let best = -1
			for (const o of all) {
				const c = o.startsWith(w) ? 0 : fuzzyCost(w, o)
				if (c >= 0 && (best < 0 || c < best)) best = c
			}
			cost += best
			return best >= 0
		})
		if (near) loose.push({ item, cost })
	}
	// A shorter name first within the first tier: "home" before "home-bolt".
	tiers[0].sort((a, b) => a.name.length - b.name.length)
	loose.sort((a, b) => a.cost - b.cost)
	return [...tiers.flat(), ...loose.map((l) => l.item)].slice(0, limit)
}
