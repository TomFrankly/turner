import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buffer } from 'node:stream/consumers';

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
  };
}

/** Enough of the Notion API, over HTTP, to publish pages with the real client. */
export async function notionApi(pages: Record<string, Json>, { pageSize = 100 } = {}) {
  const requests: string[] = [];
  const uploads = new Map<string, { filename: string; body: string; data: Buffer }>();
  /** Served at `/files/<name>`, as Notion's file store would. */
  const files = new Map<string, Buffer>();
  let throttled = 0;
  const children = new Map<string, Json[]>();
  const register = (parent: string, blocks: Json[]) => {
    children.set(parent, blocks);
    for (const child of blocks) register(child.id, child.children);
  };
  const setBody = (id: string, blocks: Json[]) => register(id, blocks);

  async function answer(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url!, 'http://host');
    const data = await buffer(request);
    const body = data.toString();
    requests.push(`${request.method} ${url.pathname}`);
    const send = (value: Json, status = 200, headers = {}) =>
      response
        .writeHead(status, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(value));
    if (url.pathname.startsWith('/files/')) {
      const file = files.get(url.pathname.slice('/files/'.length));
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
    const [, , kind, id, action] = url.pathname.split('/');
    if (kind === 'blocks' && action === 'children') {
      const start = Number(url.searchParams.get('start_cursor') ?? 0);
      const all = children.get(id!) ?? [];
      const more = start + pageSize < all.length;
      return send({
        object: 'list',
        results: all.slice(start, start + pageSize).map(({ children: _, ...rest }) => rest),
        has_more: more,
        next_cursor: more ? String(start + pageSize) : null,
      });
    }
    if (kind === 'pages' && request.method === 'GET')
      return send({ object: 'page', id, ...pages[id!] });
    if (kind === 'pages') {
      for (const [name, value] of Object.entries((JSON.parse(body) as Json).properties))
        Object.assign(pages[id!]!.properties[name], value);
      return send({ object: 'page', id, ...pages[id!] });
    }
    if (kind === 'file_uploads' && !id) {
      const { filename } = JSON.parse(body) as { filename: string };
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
        results: Object.keys(pages).map((id) => ({ object: 'page', id })),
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
    setBody,
    throttle: (times: number) => (throttled = times),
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
