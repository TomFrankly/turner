import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';
import {
  fromMarkdown,
  replaceIn,
  toMarkdown,
  withoutComments,
} from '../../../../packages/notes/test/notion-markdown.ts';

type Json = Record<string, any>;

let count = 0;

export function richText(text: string, annotations: Json = {}): Json {
  return { type: 'text', text: { content: text }, plain_text: text, annotations };
}

/** A block as the API returns it. `body` defaults to a run of plain text. */
export function block(type: string, body: string | Json, children: Json[] = []): Json {
  const content = typeof body === 'string' ? { rich_text: body ? [richText(body)] : [] } : body;
  return {
    object: 'block',
    id: `block-${++count}`,
    type,
    [type]: content,
    has_children: children.length > 0,
    children,
    created_time: new Date().toISOString(),
  };
}

/** Words of a block that someone has commented on. The API does not tell of it, except in the page's Markdown. */
export const commented = (text: string, discussion: string): Json => ({
  ...richText(text),
  comments: [discussion],
});

/** A block as it is given out. */
function given({ children: _, ...block }: Json): Json {
  const { rich_text, ...body } = block[block.type];
  if (!rich_text) return block;
  return { ...block, [block.type]: { ...body, rich_text: withoutComments(rich_text) } };
}

const MARKS: Record<string, string> = {
  heading_1: '# ',
  heading_2: '## ',
  heading_3: '### ',
  bulleted_list_item: '- ',
  numbered_list_item: '1. ',
  quote: '> ',
};

/** Blocks as Markdown, one string for each. */
const written = (blocks: Json[], depth = 0): { block: Json; mark: string; text: string }[] =>
  blocks.flatMap((block) => {
    const { rich_text = [], checked } = block[block.type];
    const mark = block.type === 'to_do' ? `- [${checked ? 'x' : ' '}] ` : (MARKS[block.type] ?? '');
    const texts = rich_text.map((item: Json) => ({
      ...item,
      comments: item.comments?.map((name: string) => `discussion://page/${block.id}/${name}`),
    }));
    return [
      { block, mark: '\t'.repeat(depth) + mark, text: toMarkdown(texts) },
      ...written(block.children, depth + 1),
    ];
  });

/** Throws where Notion would refuse blocks: its documented limits, counting UTF-16 units to be on the safe side. */
function checkBlocks(blocks: Json[], depth = 0, width = 0): number {
  if (!Array.isArray(blocks) || blocks.length > 100) throw new Error('more than 100 children');
  if (blocks.length > 0 && depth > 2) throw new Error('more than two levels of nesting');
  let count = 0;
  for (const child of blocks) {
    const body = child[child.type] as Json | undefined;
    if (!body) throw new Error(`no body for ${child.type}`);
    for (const texts of [body.rich_text ?? [], ...(body.cells ?? [])] as Json[][]) {
      if (texts.length > 100) throw new Error('more than 100 rich text objects');
      for (const { text } of texts) {
        if (!text) continue;
        if (text.content.length > 2000) throw new Error('more than 2000 characters');
        if (!text.content.isWellFormed()) throw new Error('half a character');
        if ((text.link?.url.length ?? 0) > 2000) throw new Error('more than 2000 in a URL');
      }
    }
    if ('list_start_index' in body) throw new Error('list_start_index should be not present');
    count += 1 + checkBlocks(body.children ?? [], depth + 1);
    if (child.type === 'table_row' && depth === 0 && body.cells.length !== width)
      throw new Error('not as wide as the table');
    if (child.type === 'table' && !body.children?.length) throw new Error('a table without rows');
  }
  if (depth === 0 && count > 1000) throw new Error('more than 1000 blocks');
  return count;
}

/** Blocks as they are read once they have been written. */
const stored = (blocks: Json[]): Json[] =>
  blocks.map((written) => {
    const { children = [], ...body } = written[written.type] as Json;
    const read = (texts: Json[]) =>
      texts
        .filter(({ text }) => text?.content !== '')
        .map((item) => ({
          ...item,
          plain_text: item.text?.content ?? item.equation?.expression ?? '@',
          href: item.text?.link?.url,
        }));
    for (const name of ['rich_text', 'caption']) if (body[name]) body[name] = read(body[name]);
    if (body.cells) body.cells = body.cells.map(read);
    return block(written.type, body, stored(children));
  });

function matches(page: Json, filter?: Json): boolean {
  if (!filter) return true;
  const property = page.properties[filter.property];
  if (filter.number) return property?.number === filter.number.equals;
  return (
    property?.title.map((item: Json) => item.plain_text ?? item.text.content).join('') ===
    filter.title.equals
  );
}

interface Failure {
  /** Matched against, for example, `PATCH /v1/blocks/<id>/children`. */
  request: RegExp;
  status: number;
  code: string;
  /** Whether Notion does what was asked before it fails to say so. */
  carriedOut?: boolean;
  /** How many matching requests pass first. */
  after?: number;
}

/** Enough of the Notion API, over HTTP, to publish and import pages with the real client. */
export async function notionApi(
  pages: Record<string, Json>,
  {
    pageSize = 100,
    schema = {} as Json,
    /** Schemas by the IDs of data sources, where there is more than one. */
    sources = { source: schema } as Record<string, Json>,
  } = {},
) {
  const failures: Failure[] = [];
  const requests: string[] = [];
  const uploads = new Map<string, { filename: string; body: string; data: Buffer }>();
  /** Served at `/files/<name>`, as Notion's file store would. */
  const files = new Map<string, Buffer>();
  const hidden = new Set<string>();
  const markdowns: { old_str: string; new_str: string }[][] = [];
  let throttled = 0;
  /** How long a request is on its way, and its answer, milliseconds. */
  let lag = () => 0;
  const children = new Map<string, Json[]>();
  const known = new Map<string, Json>();
  const register = (parent: string, blocks: Json[]) => {
    children.set(parent, blocks);
    const own = known.get(parent);
    if (own) Object.assign(own, { children: blocks, has_children: blocks.length > 0 });
    for (const child of blocks) {
      known.set(child.id, child);
      register(child.id, child.children);
    }
  };
  const setBody = (id: string, blocks: Json[]) => register(id, blocks);

  async function answer(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url!, 'http://host');
    const data = await buffer(request);
    const wait = () => new Promise((resolve) => setTimeout(resolve, lag()));
    if (lag() > 0) await wait();
    requests.push(`${request.method} ${url.pathname}`);
    const send = async (value: Json, status = 200, headers = {}) => {
      const text = JSON.stringify(value);
      if (lag() > 0) await wait();
      response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(text);
    };
    if (url.pathname.startsWith('/files/')) {
      const name = url.pathname.slice('/files/'.length);
      const file = files.get(name) ?? uploads.get(name)?.data;
      return response.writeHead(file ? 200 : 403).end(file);
    }
    if (throttled > 0) {
      throttled--;
      return send(
        { object: 'error', status: 429, code: 'rate_limited', message: 'Slow down' },
        429,
        { 'retry-after': '0' },
      );
    }
    const at = failures.findIndex(({ request: pattern }) =>
      pattern.test(`${request.method} ${url.pathname}`),
    );
    const failure = failures[at];
    if (failure && (failure.after ?? 0) > 0) failure.after!--;
    else if (failure) {
      failures.splice(at, 1);
      const { status, code } = failure;
      if (failure.carriedOut) respond(request, url, data, () => undefined);
      return send({ object: 'error', status, code, message: code }, status);
    }
    return respond(request, url, data, send);
  }

  function respond(
    request: IncomingMessage,
    url: URL,
    data: Buffer,
    send: (value: Json, status?: number) => unknown,
  ) {
    const refuse = (message: string) =>
      send({ object: 'error', status: 400, code: 'validation_error', message }, 400);
    const [, , kind, id, action] = url.pathname.split('/');
    const isJson = request.headers['content-type']?.startsWith('application/json');
    const json = isJson && data.length > 0 ? (JSON.parse(data.toString()) as Json) : {};
    if (isJson && data.length > 500_000) return refuse('body too large');
    if (json.children) {
      try {
        checkBlocks(json.children, 0, known.get(id ?? '')?.table?.table_width);
      } catch (error) {
        return refuse((error as Error).message);
      }
    }
    if (kind === 'blocks' && action === 'children' && request.method === 'PATCH') {
      const added = stored(json.children);
      const all = [...(children.get(id!) ?? [])];
      const { type = 'end', after_block: after } = json.position ?? {};
      const at = all.findIndex((block) => block.id === after?.id);
      if (after && at < 0) return refuse('no such block to put them after');
      all.splice(type === 'start' ? 0 : after ? at + 1 : all.length, 0, ...added);
      setBody(id!, all);
      return send({ object: 'list', results: added, has_more: false, next_cursor: null });
    }
    if (kind === 'pages' && request.method === 'POST') {
      const page = `page-${++count}`;
      const schema = sources[json.parent.data_source_id]!;
      const properties = Object.entries(schema).map(([name, { type }]) => [
        name,
        { type, [type]: ['number', 'select', 'date'].includes(type) ? null : [] },
      ]);
      const made: Json = {
        in_trash: false,
        icon: json.icon ?? null,
        parent: { type: 'data_source_id', data_source_id: json.parent.data_source_id },
        properties: Object.fromEntries(properties),
      };
      for (const [name, value] of Object.entries(json.properties as Json)) {
        if (!schema[name]) return refuse(`${name} is not a property that exists`);
        Object.assign(made.properties[name], value);
      }
      pages[page] = made;
      setBody(page, stored(json.children ?? []));
      return send({ object: 'page', id: page, url: '', ...made });
    }
    if (kind === 'data_sources' && !action)
      return sources[id!]
        ? send({ object: 'data_source', id, properties: sources[id!] })
        : send({ object: 'error', status: 404, code: 'object_not_found', message: 'No' }, 404);
    if (kind === 'databases')
      return send({ object: 'database', id, data_sources: [{ id: 'source', name: 'Books' }] });
    if (kind === 'blocks' && action === 'children') {
      const start = Number(url.searchParams.get('start_cursor') ?? 0);
      const all = children.get(id!) ?? [];
      const more = start + pageSize < all.length;
      return send({
        object: 'list',
        results: all.slice(start, start + pageSize).map(given),
        has_more: more,
        next_cursor: more ? String(start + pageSize) : null,
      });
    }
    if (kind === 'blocks') {
      const found = known.get(id!);
      const [parent, siblings] =
        [...children].find(([, blocks]) => blocks.some((block) => block.id === id)) ?? [];
      if (!found || !siblings)
        return send({ object: 'error', status: 404, code: 'object_not_found', message: 'No' }, 404);
      if (request.method === 'DELETE') {
        const left = siblings.filter((block) => block !== found);
        setBody(parent!, left);
      } else if (request.method === 'PATCH') {
        const body = json[found.type] as Json | undefined;
        if (!body) return refuse(`not a ${found.type}`);
        try {
          const width = known.get(parent!)?.table?.table_width;
          checkBlocks([{ type: found.type, [found.type]: body }], 0, width);
        } catch (error) {
          return refuse((error as Error).message);
        }
        Object.assign(
          found[found.type],
          stored([{ type: found.type, [found.type]: body }])[0]![found.type],
        );
      }
      return send(given(found));
    }
    if (kind === 'pages' && action === 'markdown') {
      if (url.searchParams.get('markdown_version') !== 'v2' && json.markdown_version !== 'v2')
        return refuse('not in this version');
      const own = known.get(id!);
      const parts = () => {
        const all = written(own ? [own] : (children.get(id!) ?? []));
        const isMissing = ({ block }: { block: Json }) => !own && hidden.has(block.id);
        return all.filter((part) => !isMissing(part));
      };
      const whole = () => parts().map(({ mark, text }) => mark + text);
      const answer = () => ({
        object: 'page_markdown',
        id,
        markdown: whole().join('\n\n'),
        truncated: hidden.size > 0,
        unknown_block_ids: own ? [] : [...hidden],
      });
      if (request.method === 'GET') return send(answer());
      const updates = json.update_content.content_updates;
      markdowns.push(updates);
      let next: string[];
      try {
        const all = written(children.get(id!) ?? []);
        const before = all.map(({ mark, text }) => mark + text);
        next = replaceIn(before.join('\n\n'), updates).split('\n\n');
        if (next.length !== before.length)
          throw new Error('This pretence keeps blocks as they are');
        all.forEach(({ block, mark }, i) => {
          if (next[i] === before[i]) return;
          block[block.type].rich_text = fromMarkdown(next[i]!.slice(mark.length)).map((item) => ({
            ...item,
            comments: item.comments!.map((url) => url.split('/').at(-1)),
          }));
        });
      } catch (error) {
        return refuse((error as Error).message);
      }
      return send(answer());
    }
    if (kind === 'pages' && request.method === 'GET') {
      const page = structuredClone(pages[id!]!);
      // An uploaded file is given out at an address of its own.
      for (const { files: attached = [] } of Object.values(page.properties) as Json[])
        for (const file of attached as Json[])
          if (file.type === 'file_upload') {
            file.file = { url: `http://${request.headers.host}/files/${file.file_upload.id}` };
            file.type = 'file';
            delete file.file_upload;
          }
      return send({ object: 'page', id, ...page });
    }
    if (kind === 'pages') {
      if (json.erase_content) setBody(id!, []);
      if (json.icon) pages[id!]!.icon = json.icon;
      for (const [name, value] of Object.entries((json.properties ?? {}) as Json) as [
        string,
        Json,
      ][])
        if (value.rich_text) {
          try {
            checkBlocks([{ type: 'paragraph', paragraph: value }]);
          } catch (error) {
            return refuse((error as Error).message);
          }
          const [text] = stored([{ type: 'paragraph', paragraph: { ...value } }]);
          Object.assign(pages[id!]!.properties[name], text!.paragraph);
        } else if (value.title) {
          const [text] = stored([{ type: 'paragraph', paragraph: { rich_text: value.title } }]);
          pages[id!]!.properties[name].title = text!.paragraph.rich_text;
        } else Object.assign(pages[id!]!.properties[name], value);
      return send({ object: 'page', id, ...pages[id!] });
    }
    if (kind === 'file_uploads' && !id) {
      const { filename } = json as { filename: string };
      const upload = `upload-${uploads.size + 1}`;
      uploads.set(upload, { filename, body: '', data: Buffer.alloc(0) });
      return send({ object: 'file_upload', id: upload });
    }
    if (kind === 'file_uploads' && action === 'send') {
      // The one part of a multipart form, between its headers and the closing boundary.
      const part = data.subarray(data.indexOf('\r\n\r\n') + 4, data.lastIndexOf('\r\n--'));
      Object.assign(uploads.get(id!)!, { data: part, body: part.toString() });
      return send({ object: 'file_upload', id });
    }
    if (kind === 'data_sources')
      return send({
        object: 'list',
        results: Object.entries(pages)
          .filter(([, page]) => page.parent.data_source_id === id && matches(page, json.filter))
          .map(([id, page]) => ({ object: 'page', id, url: '', ...page })),
        has_more: false,
        next_cursor: null,
      });
    send({ object: 'error', status: 404, code: 'object_not_found', message: 'Not found' }, 404);
  }

  const server = createServer((request, response) => void answer(request, response));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    uploads,
    files,
    /** What has been replaced in Markdown. */
    markdowns,
    /** Blocks that the Markdown of a page leaves out, as of a very long one. */
    hidden,
    setBody,
    childrenOf: (id: string) => children.get(id) ?? [],
    fail: (failure: Failure) => failures.push(failure),
    recover: () => void failures.splice(0),
    throttle: (times: number) => (throttled = times),
    slow: (times: () => number) => (lag = times),
    close: () => server.close(),
  };
}

export function row(title: string, files: Json[] = []): Json {
  return {
    in_trash: false,
    parent: { type: 'data_source_id', data_source_id: 'source' },
    properties: {
      Name: { type: 'title', title: [richText(title)] },
      Book: { type: 'files', files },
    },
  };
}
