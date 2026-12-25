/** Finds the tags of Notion-flavoured Markdown, which nest blocks in a way that CommonMark does not. */

export interface Tag {
  name: string;
  attributes: Record<string, string>;
}

/** Kept out of the way of the Markdown parser, which sees only a stand-in for it. */
export type Kept =
  | { type: 'element'; tag: Tag; body: string }
  | { type: 'math'; tex: string; display: boolean; source: string }
  | { type: 'code'; text: string; source: string }
  | { type: 'citation'; url: string; source: string };

const OPEN = '\ue000';
const CLOSE = '\ue001';
export const STAND_IN = /\ue000(\d+)\ue001/;

const ATTRIBUTES = String.raw`((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*`;

const BLOCK_NAMES =
  'p h1 h2 h3 h4 h5 h6 quote blockquote toggle details summary ul ol li callout columns column tabs tab todo equation ' +
  'table-of-contents table_of_contents image pdf file audio video bookmark embed external_object_instance page folder ' +
  'database synced-block synced-block-reference synced_block synced_block_reference meeting-notes ' +
  'meeting-notes-section-notes meeting-notes-section-summary meeting-notes-section-transcript notes transcript mail ' +
  'custom-block unknown empty-block table colgroup thead tbody tr td th div section article figure figcaption center';
/** Longest first, since one name may begin another. */
const NAMES = BLOCK_NAMES.split(' ')
  .sort((a, b) => b.length - a.length)
  .join('|');

const OPENING = new RegExp(String.raw`^([ \t]*)<(${NAMES})(?![\w-])${ATTRIBUTES}(\/)?>`, 'i');
const CLOSING = new RegExp(String.raw`<\/(${NAMES})(?![\w-])`, 'gi');
const FENCE = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/;

const ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

export const decodeEntities = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[(name as string).toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex as string, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

export function parseAttributes(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of source.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    out[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? 'true');
  }
  return out;
}

/** Follows fenced code through the lines of a text. */
export class FenceTracker {
  #fence = '';

  /** Whether the line belongs to fenced code, its fences included. */
  take(line: string): boolean {
    const m = FENCE.exec(line);
    if (this.#fence) {
      const closes =
        m && m[1]![0] === this.#fence[0] && m[1]!.length >= this.#fence.length && !m[2]!.trim();
      if (closes) this.#fence = '';
      return true;
    }
    if (!m || (m[1]![0] === '`' && m[2]!.includes('`'))) return false;
    this.#fence = m[1]!;
    return true;
  }
}

/**
 * Replaces block elements and mathematics with stand-ins, each block on a line of its own, so that what is left
 * is ordinary Markdown. The bodies of elements are left alone, to be parsed in their turn.
 */
export class Extractor {
  readonly kept: Kept[] = [];
  readonly #malformed: (text: string) => void;

  constructor(malformed: (text: string) => void) {
    this.#malformed = malformed;
  }

  #keep(kept: Kept): string {
    this.kept.push(kept);
    return `${OPEN}${this.kept.length - 1}${CLOSE}`;
  }

  extract(source: string): string {
    const out: string[] = [];
    let prose: string[] = [];
    const flush = (): void => {
      if (prose.length > 0) out.push(this.#inline(prose.join('\n')));
      prose = [];
    };
    const own = (indent: string, kept: Kept): void => {
      flush();
      out.push('', indent + this.#keep(kept), '');
    };

    const lines = source.split('\n');
    // Past the last closing tag of its name a tag has no end, and looking for one would take ever longer.
    const lastClosing = new Map<string, number>();
    lines.forEach((line, i) => {
      for (const m of line.matchAll(CLOSING)) lastClosing.set(m[1]!.toLowerCase(), i);
    });
    const fences = new FenceTracker();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (fences.take(line)) {
        flush();
        out.push(line);
        continue;
      }
      if (/^\s*\$\$/.test(line)) {
        const math = displayMath(lines, i);
        if (math) {
          own(/^\s*/.exec(line)![0], math.kept);
          i = math.last;
          continue;
        }
      }
      const opening = OPENING.exec(line);
      if (!opening) {
        // Closing tags are taken with their opening tags, so this one has none.
        const stray = new RegExp(String.raw`^\s*<\/(?:${NAMES})>\s*$`, 'i').test(line);
        if (stray) this.#malformed(line.trim());
        else prose.push(line);
        continue;
      }
      const [whole, indent, name, attributes, isEmpty] = opening as unknown as string[];
      const tag: Tag = { name: name!.toLowerCase(), attributes: parseAttributes(attributes!) };
      const beside = line.slice(whole!.length);
      if (isEmpty) {
        own(indent!, { type: 'element', tag, body: '' });
        if (beside.trim()) lines[i--] = indent + beside.trimStart();
        continue;
      }
      const closes = (lastClosing.get(tag.name) ?? -1) >= i;
      const rest = closes ? [beside, ...lines.slice(i + 1)] : [];
      const end = closes ? closingTag(rest, tag.name) : null;
      if (!end) {
        // Without its end, the tag is dropped and what it held is kept.
        this.#malformed(whole!.trim());
        if (beside.trim()) lines[i--] = indent + beside.trimStart();
        continue;
      }
      const body = [...rest.slice(0, end.line), rest[end.line]!.slice(0, end.from)];
      own(indent!, { type: 'element', tag, body: dedent(body, indent!) });
      const after = rest[end.line]!.slice(end.to);
      i += end.line;
      if (after.trim()) lines[i--] = indent + after.trimStart();
    }
    flush();
    return out.join('\n');
  }

  /** Puts aside what may hold characters that mean something in Markdown. */
  #inline(text: string): string {
    const pattern =
      /\\[\s\S]|https?:\/\/[^\s<>()\]]+|(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|<code>([\s\S]*?)<\/code>|\$`([^`\n]+)`\$|\$(?=[^\s$])((?:\\.|[^\\$\n])*?[^\s\\$])\$(?![\w$])|\[\^(https?:\/\/[^\]\s]+)\]/gi;
    return text.replace(pattern, (source: string, ticks, code, fenced, tex, url) => {
      if (code !== undefined) {
        const plain = decodeEntities((code as string).replace(/\\([<>])/g, '$1'));
        return plain ? this.#keep({ type: 'code', text: plain, source }) : '';
      }
      const math = (fenced ?? tex) as string | undefined;
      if (math !== undefined) {
        return this.#keep({ type: 'math', tex: math, display: false, source });
      }
      if (url !== undefined) return this.#keep({ type: 'citation', url: url as string, source });
      return source;
    });
  }

  /** Undoes the stand-ins where they were not wanted, as in the address of a link. */
  restore(text: string): string {
    return text.replace(new RegExp(STAND_IN, 'g'), (whole, index) => {
      const kept = this.kept[Number(index)];
      return kept && kept.type !== 'element' ? kept.source : whole;
    });
  }
}

function displayMath(lines: string[], from: number): { kept: Kept; last: number } | null {
  const first = lines[from]!.trim().slice(2);
  if (first.endsWith('$$') && first.length > 2) {
    const tex = first.slice(0, -2).trim();
    return { kept: { type: 'math', tex, display: true, source: lines[from]! }, last: from };
  }
  for (let i = from + 1; i < lines.length; i++) {
    const line = lines[i]!.trimEnd();
    if (!line.endsWith('$$')) continue;
    const tex = [first, ...lines.slice(from + 1, i), line.slice(0, -2)].join('\n').trim();
    const source = lines.slice(from, i + 1).join('\n');
    return { kept: { type: 'math', tex, display: true, source }, last: i };
  }
  return null;
}

/** Where the element ends, allowing for others of the same name inside it. */
function closingTag(
  lines: string[],
  name: string,
): { line: number; from: number; to: number } | null {
  const tags = new RegExp(
    String.raw`(\`+)(?!\`).*?(?<!\`)\1(?!\`)|\\<|<(\/)?${name}(?![\w-])${ATTRIBUTES}(\/)?>`,
    'gi',
  );
  const fences = new FenceTracker();
  let depth = 1;
  for (const [i, line] of lines.entries()) {
    if (fences.take(line)) continue;
    for (const m of line.matchAll(tags)) {
      const [whole, ticks, closes, , isEmpty] = m;
      if (ticks || whole === '\\<' || isEmpty) continue;
      depth += closes ? -1 : 1;
      if (depth === 0) return { line: i, from: m.index, to: m.index + whole.length };
    }
  }
  return null;
}

/** Removes the element's own indentation, and any that all of its lines share. */
function dedent(lines: string[], indent: string): string {
  const own = lines.map((line, i) =>
    i > 0 && line.startsWith(indent) ? line.slice(indent.length) : line,
  );
  const inner = own.slice(1).filter((line) => line.trim() !== '');
  const shared =
    inner.length > 0 ? Math.min(...inner.map((line) => /^[ \t]*/.exec(line)![0].length)) : 0;
  return own
    .map((line, i) =>
      i === 0 ? line : line.slice(Math.min(shared, /^[ \t]*/.exec(line)![0].length)),
    )
    .join('\n');
}
