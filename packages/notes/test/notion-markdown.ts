import type { NotionAnnotations, NotionRichText } from '../src/notion.ts';

/**
 * A pretence of how Notion writes text as Markdown (v2) and reads it again, made from its documentation and apart from the
 * code that it is to test. `comments` are what the API does not tell of: those on some words of a block.
 */
export type Text = NotionRichText & { comments?: string[] };

const PLAIN = ['bold', 'italic', 'strikethrough', 'underline', 'code'] as const;
type Layer = (typeof PLAIN)[number] | 'comments' | 'color' | 'link';
export const LAYERS: Layer[] = [
  'comments',
  'link',
  'color',
  'bold',
  'italic',
  'strikethrough',
  'underline',
  'code',
];

const TAGS = { bold: 'b', italic: 'i', strikethrough: 's', underline: 'u' } as const;
const MARKERS = { bold: '**', italic: '*', strikethrough: '~~', underline: '' } as const;

const valueOf = (item: Text, layer: Layer): string => {
  if (layer === 'comments') return (item.comments ?? []).join(',');
  if (layer === 'link') return item.text?.link?.url ?? '';
  if (layer === 'color') return (item.annotations?.color ?? 'default').replace('default', '');
  return item.annotations?.[layer] ? 'yes' : '';
};

const escape = (text: string) =>
  text.replace(/[\\*~`$[\]<>{}|^]/g, '\\$&').replaceAll('\n', '\\\n');

const isWord = (text = ' ') => /[\p{L}\p{N}]/u.test(text);

/** @param layers in which order markup is nested, the outermost first */
export function toMarkdown(items: readonly Text[], layers: readonly Layer[] = LAYERS): string {
  const [layer, ...inner] = layers;
  if (!layer)
    return items
      .map((item) => {
        if (item.mention) {
          const { type } = item.mention as { type: string };
          const value = (item.mention as Record<string, any>)[type];
          return type === 'date'
            ? `<date start="${value.start}" />`
            : `<mention url="user://${value.id}">${item.plain_text}</mention>`;
        }
        if (item.equation) return `$${item.equation.expression}$`;
        const { content } = item.text as { content: string };
        return item.annotations?.code ? content : escape(content);
      })
      .join('');
  let out = '';
  for (let i = 0; i < items.length;) {
    const value = valueOf(items[i]!, layer);
    let j = i + 1;
    while (j < items.length && valueOf(items[j]!, layer) === value) j++;
    const text = toMarkdown(items.slice(i, j), inner);
    if (!value) out += text;
    else if (layer === 'comments') out += `<span discussion-urls="${value}">${text}</span>`;
    else if (layer === 'link') out += `[${text}](${value})`;
    else if (layer === 'color')
      out += `<span color="${value.replace('_background', '_bg')}">${text}</span>`;
    else if (layer === 'code') out += `\`${text}\``;
    else {
      const next = items[j] ? toMarkdown([items[j]!], inner) : '';
      // Markers mean nothing beside spaces, or between a letter and a sign.
      const isSafe =
        MARKERS[layer] &&
        isWord(text[0]) &&
        isWord(text.at(-1)) &&
        /^[^\p{L}\p{N}*~]?$/u.test(out.at(-1) ?? '') &&
        /^[^\p{L}\p{N}*~]?$/u.test(next[0] ?? '');
      out += isSafe
        ? `${MARKERS[layer]}${text}${MARKERS[layer]}`
        : `<${TAGS[layer]}>${text}</${TAGS[layer]}>`;
    }
    i = j;
  }
  return out;
}

const TOKENS =
  /(?<mention><mention url="user:\/\/(?<user>[^"]*)">(?<label>.*?)<\/mention>)|<date start="(?<date>[^"]*)" \/>|\$(?<math>[^$\n]+)\$|<(?<tag>b|i|s|u)>|<span(?<attributes>(?: [\w-]+="[^"]*")+)>|<\/(?<end>b|i|s|u|span)>|`(?<code>[^`]*)`|\\(?<escaped>[\s\S])|\]\((?<url>[^)]*)\)|(?<open>\[)|(?<marker>\*\*|\*|~~)|(?<rest>[\s\S])/gu;

/** The text of a block, without what makes it a list item or heading. */
export function fromMarkdown(markdown: string): Text[] {
  const out: Text[] = [];
  let annotations: NotionAnnotations = {};
  let comments: string[] = [];
  const stack: {
    name: string;
    from: number;
    annotations: NotionAnnotations;
    comments: string[];
  }[] = [];
  const push = (name: string) => stack.push({ name, from: out.length, annotations, comments });
  const pop = (name: string) => {
    const top = stack.pop();
    if (top?.name !== name) throw new Error(`${name} closes ${top?.name} in ${markdown}`);
    ({ annotations, comments } = top);
    return top.from;
  };
  const add = (item: Text) =>
    out.push({ ...item, annotations: { ...annotations, ...item.annotations }, comments });
  const say = (content: string, more: NotionAnnotations = {}) =>
    add({ type: 'text', text: { content }, plain_text: content, annotations: more });
  for (const match of markdown.matchAll(TOKENS)) {
    const {
      user,
      label,
      date,
      math,
      tag,
      attributes,
      end,
      code,
      escaped,
      url,
      open,
      marker,
      rest,
    } = match.groups!;
    const isOf = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(attributes ?? '')?.[1];
    if (user !== undefined)
      add({ type: 'mention', mention: { type: 'user', user: { id: user } }, plain_text: label! });
    else if (date)
      add({ type: 'mention', mention: { type: 'date', date: { start: date } }, plain_text: date });
    else if (math) add({ type: 'equation', equation: { expression: math }, plain_text: math });
    else if (tag) {
      push(tag);
      const style = PLAIN.find((name) => name !== 'code' && TAGS[name] === tag)!;
      annotations = { ...annotations, [style]: true };
    } else if (attributes) {
      push('span');
      const color = isOf('color')?.replace('_bg', '_background');
      if (color) annotations = { ...annotations, color };
      const urls = isOf('discussion-urls');
      if (urls) comments = [...comments, ...urls.split(',')];
    } else if (end) pop(end);
    else if (code !== undefined) for (const c of code) say(c, { code: true });
    else if (escaped) say(escaped);
    else if (open) push('link');
    else if (url !== undefined) {
      for (const item of out.slice(pop('link'))) if (item.text) item.text.link = { url };
    } else if (marker) {
      const before = markdown[match.index - 1] ?? ' ';
      const after = markdown[match.index + marker.length] ?? ' ';
      const isSign = (text: string) => /[\p{P}\p{S}]/u.test(text);
      const flanks = (from: string, to: string) =>
        !/\s/.test(to) && (!isSign(to) || /\s/.test(from) || isSign(from));
      const style = PLAIN.find((name) => name !== 'code' && MARKERS[name] === marker)!;
      if (stack.at(-1)?.name === marker && flanks(after, before)) pop(marker);
      else if (flanks(before, after)) {
        push(marker);
        annotations = { ...annotations, [style]: true };
      } else for (const c of marker) say(c);
    } else say(rest!);
  }
  if (stack.length > 0) throw new Error(`${stack.at(-1)!.name} is open in ${markdown}`);
  return merged(out);
}

const keyOf = (item: Text) => JSON.stringify(LAYERS.map((layer) => valueOf(item, layer)));

/** Joins what looks the same. */
export function merged(items: readonly Text[], keyOfItem: (item: Text) => string = keyOf): Text[] {
  const out: Text[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last?.text && item.text && keyOfItem(last) === keyOfItem(item)) {
      const content = `${last.text.content}${item.text.content}`;
      out[out.length - 1] = { ...last, text: { ...last.text, content }, plain_text: content };
    } else out.push(item);
  }
  return out;
}

/** Text as the API returns it. */
export const withoutComments = (items: readonly Text[]): NotionRichText[] =>
  merged(
    items.map(({ comments: _, ...item }) => item),
    (item) => keyOf({ ...item, comments: [] }),
  );

/** Changes text as `update_content` does. */
export function replaceIn(
  markdown: string,
  updates: { old_str: string; new_str: string }[],
): string {
  for (const { old_str, new_str } of updates) {
    const count = markdown.split(old_str).length - 1;
    if (!old_str || count !== 1) throw new Error(`${count} matches for ${old_str}`);
    markdown = markdown.replace(old_str, () => new_str);
  }
  return markdown;
}
