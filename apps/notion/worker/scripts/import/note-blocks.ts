import { markdownToBlocks, type BlockRequest, type NotionBlock } from '@turner/notes';
import { Refusal } from './connection.ts';

type Json = Record<string, unknown>;
interface Text {
  plain_text?: string;
  href?: string | null;
  equation?: { expression?: string };
  annotations?: Json;
}

/** The names of languages that Notion knows, except those that are the same as the ones people write. */
const LANGUAGES: Record<string, string> = {
  bash: 'bash',
  cpp: 'c++',
  cs: 'c#',
  csharp: 'c#',
  dockerfile: 'docker',
  fsharp: 'f#',
  js: 'javascript',
  jsx: 'javascript',
  kt: 'kotlin',
  make: 'makefile',
  md: 'markdown',
  objc: 'objective-c',
  ps1: 'powershell',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'shell',
  tex: 'latex',
  ts: 'typescript',
  tsx: 'typescript',
  yml: 'yaml',
  zsh: 'shell',
};
const SAME = new Set(
  (
    'abap abc agda arduino assembly basic bnf c c# c++ clojure coffeescript coq css dart dhall diff docker ebnf elixir ' +
    'elm erlang f# flow fortran gherkin glsl go graphql groovy haskell hcl html idris java javascript json julia kotlin ' +
    'latex less lisp livescript lua makefile markdown markup matlab mathematica mermaid nix objective-c ocaml pascal ' +
    'perl php powershell prolog protobuf purescript python r racket reason ruby rust sass scala scheme scss shell ' +
    'smalltalk solidity sql swift toml typescript vb.net verilog vhdl webassembly xml yaml'
  ).split(' '),
);

function languageOf(name = ''): string {
  const lower = name.toLowerCase();
  return LANGUAGES[lower] ?? (SAME.has(lower) ? lower : 'plain text');
}

const STYLES = ['bold', 'italic', 'strikethrough', 'underline', 'code', 'color'];
/** Notion refuses links that lead nowhere by themselves, such as those to another file. */
const isAddress = (url?: string | null): url is string =>
  /^(https?:\/\/|mailto:)./i.test(url ?? '');

/** Rich text as it is sent. A piece holds 2,000 UTF-16 units, and a character takes at most two. */
const textRequests = (items: readonly Text[] = []): Json[] =>
  items.flatMap(({ plain_text = '', href, equation, annotations = {} }): Json[] => {
    const kept = Object.fromEntries(
      Object.entries(annotations).filter(([name]) => STYLES.includes(name)),
    );
    if (equation) return [{ type: 'equation', equation, annotations: kept }];
    const link = isAddress(href) ? { link: { url: href } } : {};
    return (plain_text.match(/.{1,1000}/gsu) ?? []).map((content) => ({
      type: 'text',
      text: { content, ...link },
      annotations: kept,
    }));
  });

/** The contents of each kind of block, apart from its text and the blocks inside it. */
const DETAILS: Record<string, (body: any, children: readonly NotionBlock[]) => Json> = {
  paragraph: () => ({}),
  heading_1: () => ({}),
  heading_2: () => ({}),
  heading_3: () => ({}),
  heading_4: () => ({}),
  bulleted_list_item: () => ({}),
  numbered_list_item: ({ list_start_index: start = 1 }) =>
    start === 1 ? {} : { list_start_index: start },
  to_do: ({ checked = false }) => ({ checked }),
  toggle: () => ({}),
  quote: () => ({}),
  callout: ({ icon }) => (icon?.emoji ? { icon: { type: 'emoji', emoji: icon.emoji } } : {}),
  code: ({ language }) => ({ language: languageOf(language) }),
  divider: () => ({}),
  equation: ({ expression }) => ({ expression }),
  table: ({ has_column_header = false, has_row_header = false }, [first]) => ({
    has_column_header,
    has_row_header,
    table_width: (first as any).table_row.cells.length,
  }),
  table_row: () => ({}),
  image: ({ external, caption }) => {
    if (!isAddress(external?.url)) throw new Refusal('it has a picture that is not on the web');
    return {
      type: 'external',
      external: { url: external.url },
      ...(caption?.length && { caption: textRequests(caption) }),
    };
  },
};

/** Markdown as ordinary Notion blocks, one for each paragraph, heading and item. */
export function noteBlocks(markdown: string): BlockRequest[] {
  return markdownToBlocks(markdown, { dialect: 'notion' }).map(request);
}

function request(block: NotionBlock): BlockRequest {
  const type = block.type ?? '';
  const details = DETAILS[type];
  if (!details) throw new Refusal(`it has a block of the kind “${type}”, which is not imported`);
  const { rich_text, cells, ...rest } = ((block as unknown as Json)[type] ?? {}) as {
    rich_text?: Text[];
    cells?: Text[][];
  };
  const children = block.children ?? [];
  const body: Json = details(rest, children);
  if (rich_text) body.rich_text = textRequests(rich_text);
  if (type === 'table_row') body.cells = cells!.map(textRequests);
  if (((body.rich_text as Json[] | undefined)?.length ?? 0) > 100)
    throw new Refusal('it has a paragraph with more than 100 changes of style');
  if (children.length > 0) body.children = children.map(request);
  return { type, [type]: body } as unknown as BlockRequest;
}
