/**
 * Mentions: a thing or a date in a page's text, picked from the `@` menu (menus.ts, PageEditor).
 *
 * A mention holds a global id (`tile:spikes`, `date:today`) and the name it had when it was made,
 * never the whole item; the app names, finds and opens its things through one source (`setMentionSource`).
 *
 * Dates are the kit's own, so every app has them:
 *  - `date:now` and `date:today` are live: the chip shows the time or the day as it is when drawn,
 *    and every chip is drawn again each half-minute.
 *  - `date:2026-11-19` is a fixed day and `date:2026-11-19T15:00` a fixed time: Tomorrow, Yesterday
 *    or a typed phrase (`@next friday`, `@3pm`, `@in 2 weeks`, read by chrono-node) become one.
 *
 * The chip is the page UI's (ui/mention-view.ts) and inserting is in insert.ts; this file has no
 * DOM or Svelte, so the schema can load anywhere. The source is a service (core/services.ts):
 * `setMentionSource` sets the default, and an editor's own `services.mentions` wins.
 *
 * In Markdown a mention is `[@Name](mention:<id>)` (its rules are in markdown.ts), so a reader of
 * the text sees `@Name`.
 */
import type { OpenRequest } from '../../core/open';
import type { NodeSpec } from 'prosemirror-model';
import { defaults, setDefault, type MentionHit, type MentionInfo, type MentionSource } from '../../core/services';

export type { MentionHit, MentionInfo, MentionSource } from '../../core/services';

/** Lets `@` find the app's things. Chips already drawn are drawn again with its names. */
export function setMentionSource(s: MentionSource) {
	setDefault('mentions', s);
	for (const f of redraws) f();
}
const redraws = new Set<() => void>();
/** Called when the source changes (ui/mention-view.ts redraws its chips). */
export function onMentionSource(f: () => void): void {
	redraws.add(f);
}

/** The Lucide icons the dates and a gone mention use, for an app that registers its icons ahead. */
export const MENTION_ICONS = ['calendar-sync', 'clock', 'calendar', 'calendar-clock', 'circle-help', 'at-sign'];

// ── Dates ──────────────────────────────────────────────────────────────────────────────────────

/** A fixed day, `date:2026-11-19`, or a day and a time of day, `date:2026-11-19T15:00` (the viewer's own clock). */
const FIXED = /^date:(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
const pad = (n: number) => String(n).padStart(2, '0');
/** A day as `YYYY-MM-DD`, in the viewer's own time zone. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (days: number, now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
const fmtDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const fmtTime = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** What a date mention says now, or null if the id isn't a date. */
export function dateInfo(id: string, now = new Date()): MentionInfo | null {
	if (id === 'date:today') return { label: fmtDay(now), icon: 'lucide:calendar-sync', tip: 'Today (always the current day)' };
	if (id === 'date:now') return { label: `${fmtDay(now)}, ${fmtTime(now)}`, icon: 'lucide:clock', tip: 'Now (always the current time)' };
	const m = FIXED.exec(id);
	if (!m) return null;
	const [y, mo, d, h, mi] = m.slice(1).map((v) => (v === undefined ? undefined : Number(v)));
	const date = new Date(y!, mo! - 1, d!, h ?? 0, mi ?? 0);
	if (date.getMonth() !== mo! - 1 || date.getDate() !== d) return null;
	return h === undefined ? { label: fmtDay(date), icon: 'lucide:calendar', tip: id.slice(5) } : { label: `${fmtDay(date)}, ${fmtTime(date)}`, icon: 'lucide:calendar-clock', tip: id.slice(5).replace('T', ' ') };
}

// Phrases ("next friday", "in 2 weeks", "3pm", "dec 1 at 9:30") are read by chrono-node's English
// parser, loaded on first use so it stays out of an app's first bundle. Taking `en` by
// destructuring the import lets a bundler leave the other languages out.
type Chrono = typeof import('chrono-node').en;
let chrono: Chrono | null = null;
let loading: Promise<void> | null = null;
/** Loads the phrase reader; safe to call often. Until it's in, only `YYYY-MM-DD` is read. */
export function loadNaturalDates(): Promise<void> {
	loading ??= import('chrono-node').then(
		({ en }): void => {
			chrono = en;
		},
		(e): never => {
			loading = null;
			throw e;
		},
	);
	return loading;
}

/** The date a whole phrase names, as a mention id: a day, or a day and time when one was said. Null when it isn't one date. */
export function typedDate(text: string, now = new Date()): string | null {
	const t = text.trim();
	if (!t) return null;
	if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return dateInfo(`date:${t}`) ? `date:${t}` : null;
	if (!chrono) return null;
	const [r] = chrono.casual.parse(t, now, { forwardDate: true });
	// The whole text must be the date (words around one aren't dropped), and one date, not a range.
	if (!r || r.index !== 0 || r.text.length !== t.length || r.end) return null;
	const d = r.start.date();
	return r.start.isCertain('hour') ? `date:${dayOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}` : `date:${dayOf(d)}`;
}

/** The date rows for what's typed after `@`: the date a phrase names, then Today, Now, Tomorrow and Yesterday as they match. */
export function dateHits(query: string, now = new Date()): MentionHit[] {
	const q = query.trim().toLowerCase();
	const rows: (MentionHit & { words: string })[] = [
		{ id: 'date:today', label: 'Today', group: 'Date', icon: 'lucide:calendar-sync', hint: fmtDay(now), words: 'today date day' },
		{ id: 'date:now', label: 'Now', group: 'Date', icon: 'lucide:clock', hint: fmtTime(now), words: 'now time current' },
		{ id: `date:${dayOf(shift(1, now))}`, label: 'Tomorrow', group: 'Date', icon: 'lucide:calendar', hint: fmtDay(shift(1, now)), words: 'tomorrow date' },
		{ id: `date:${dayOf(shift(-1, now))}`, label: 'Yesterday', group: 'Date', icon: 'lucide:calendar', hint: fmtDay(shift(-1, now)), words: 'yesterday date' },
	];
	const found: MentionHit[] = rows.filter((r) => !q || r.label.toLowerCase().startsWith(q) || r.words.split(' ').some((w) => w.startsWith(q))).map(({ words: _, ...r }) => r);
	const id = q && !['today', 'now'].includes(q) ? typedDate(q, now) : null;
	const info = id && !found.some((r) => r.id === id) ? dateInfo(id, now) : null;
	if (id && info) found.unshift({ id, label: info.label, group: 'Date', icon: typeof info.icon === 'string' ? info.icon : undefined });
	return found;
}

/**
 * Every row the `@` menu shows for this query: dates first (unless the source turns them off, or
 * `dates: false` for the `[[` menu, which links to pages), then the app's things.
 */
export const mentionHits = (query: string, source: MentionSource = defaults.mentions, o: { dates?: boolean } = {}): MentionHit[] => [...(source.dates === false || o.dates === false ? [] : dateHits(query)), ...source.search(query)];

/** What a mention shows: the date, the thing's name now, or (gone) the source's placeholder, else the name it was made with. */
export function mentionInfo(id: string, made = '', source: MentionSource = defaults.mentions): MentionInfo & { gone?: boolean } {
	const now = dateInfo(id) ?? source.get(id);
	if (now) return now;
	const missing = source.missing?.(id, made);
	return { icon: 'lucide:circle-help', tip: 'Not found', ...missing, label: missing?.label || made || id, gone: true };
}

/** Draws every chip again: the app's names changed (a thing renamed, here or by someone else). */
export function redrawMentions(): void {
	for (const f of redraws) f();
}
/** Goes to a mention's thing through the source (a date has nowhere to go): false when the source can't open things. `how`: how a click asked (core/open.ts). */
export const openMention = (id: string, source: MentionSource = defaults.mentions, how?: OpenRequest) => (id.startsWith('date:') || !source.open ? false : (how ? source.open(id, how) : source.open(id), true));

// ── The node ──────────────────────────────────────────────────────────────────────

export const mentionSpec: NodeSpec = {
	inline: true,
	group: 'inline',
	atom: true,
	selectable: true,
	/** `label`: the name when it was made, kept for when the thing is gone and for the Markdown. */
	attrs: { id: { default: '' }, label: { default: '' } },
	// Copied text and textBetween read what the chip shows. Its name sits in its own span, as the
	// chip draws it (ui/mention-view.ts), so a long one wraps in a static copy too.
	leafText: (node) => `@${mentionInfo(String(node.attrs.id), String(node.attrs.label)).label}`,
	parseDOM: [{ tag: 'span[data-mention]', getAttrs: (dom) => ({ id: (dom as HTMLElement).getAttribute('data-mention') ?? '', label: (dom as HTMLElement).getAttribute('data-label') ?? '' }) }],
	toDOM: (node) => ['span', { class: 'pm-mention', 'data-mention': String(node.attrs.id), 'data-label': String(node.attrs.label) }, ['span', { class: 'pm-mention-text' }, mentionInfo(String(node.attrs.id), String(node.attrs.label)).label]],
};

