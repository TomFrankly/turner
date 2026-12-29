import {
  clipboard,
  type Command,
  type EditorState,
  type Extension,
  hardBreak,
  heading,
  history,
  InputRule,
  link,
  list,
  marks,
  menus,
  type Node,
  type NodeSpec,
  paragraph,
  type RuleEntry,
  ruleRefused,
  smartInput,
  softKeyboard,
  undoHistory,
} from '@parasolui/editor';
import type { BlockKind, Inline } from '@turner/core';
import { addRow, type Draft, indent, insertDivider, removeRow, toggleKind } from '../draft.ts';

/** Changes the text and the selection, as one step for undo. */
export type Apply = (operation: (draft: Draft) => Draft, label: string) => void;

const depthOf = (node: Node): number => Number(node.attrs.depth ?? 0);

const isIn = ({ selection: { $from } }: EditorState, kinds: RegExp): boolean =>
  $from.depth === 1 && kinds.test($from.parent.type.name);

/** Whether the block with the start of the selection can become another kind: not a part, nor one with others inside. */
function canTurn(state: EditorState): boolean {
  const { selection, doc } = state;
  const { $from } = selection;
  if ($from.depth !== 1 || isIn(state, /^(title|caption|cell|code_block)$/)) return false;
  // Books that take only texts keep the callouts they have.
  if (isIn(state, /^callout$/) && !state.schema.cached.takesAll) return false;
  const next = doc.maybeChild($from.index(0) + 1);
  return !next || next.type.name === 'chapter' || depthOf(next) <= depthOf($from.parent);
}

/** The fields that prosemirror-inputrules keeps to itself. */
interface OpenRule {
  match: RegExp;
  handler(state: EditorState, match: RegExpMatchArray, start: number, end: number): never;
}

/** Leaves what was typed alone where the block has to stay what it is. */
function onlyWhereItTurns(entry: RuleEntry): RuleEntry {
  const { match, handler } = ('rule' in entry ? entry.rule : entry) as unknown as OpenRule;
  return new InputRule(match, (state, found, start, end) => {
    // Lists begin at one, as nothing says otherwise where the book is saved.
    const number = /^\s*(\d+)/.exec(found[0])?.[1];
    if (number && number !== '1' && !followsNumber(state)) return null;
    return canTurn(state) ? handler(state, found, start, end) : null;
  });
}

function followsNumber({ selection: { $from }, doc }: EditorState): boolean {
  const before = doc.maybeChild($from.index(0) - 1);
  return before?.attrs.kind === 'ordered' && depthOf(before) === depthOf($from.parent);
}

const turning = (extension: Extension): Extension => ({
  ...extension,
  inputRules: (context) => (extension.inputRules?.(context) ?? []).map(onlyWhereItTurns),
  slashItems: (context) =>
    (extension.slashItems?.(context) ?? []).map((item) => ({ ...item, fits: canTurn })),
});

/** What every block has. Nothing here changes how deep one is, as that could not be saved. */
const placed: Extension = {
  name: 'placed',
  blockAttrs: { id: { default: null }, depth: { default: 0 } },
};

const toQuote: Command = (state, dispatch) => {
  const { $from } = state.selection;
  const { id, depth } = $from.parent.attrs;
  dispatch?.(state.tr.setBlockType($from.pos, $from.pos, state.schema.nodes.quote!, { id, depth }));
  return true;
};

const quote: Extension = {
  name: 'quote',
  nodes: {
    quote: {
      content: 'inline*',
      group: 'block',
      defining: true,
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: () => ['blockquote', 0],
    },
  },
  inputRules: () => [
    new InputRule(/^\s*[>"“]\s$/, (state, _match, start, end) => {
      if (ruleRefused(state, start, end) || state.selection.$from.parent.type.name !== 'paragraph')
        return null;
      const { id, depth } = state.selection.$from.parent.attrs;
      const transaction = state.tr.delete(start, end);
      return transaction.setBlockType(start, start, state.schema.nodes.quote!, { id, depth });
    }),
  ],
  slashItems: () => [
    {
      id: 'quote',
      label: 'Quote',
      hint: '>',
      words: 'blockquote citation',
      aliases: ['>', '"'],
      run: toQuote,
    },
  ],
  markdown: {
    blocks: [
      {
        name: 'quote',
        priority: 50,
        starts: (lines, at) => /^ {0,3}>/.test(lines[at]!),
        parse(lines, at, reader) {
          let end = at;
          while (end < lines.length && /^ {0,3}>/.test(lines[end]!)) end++;
          const own = lines.slice(at, end).map((line) => line.replace(/^ {0,3}> ?/, ''));
          const nodes = own
            .join('\n')
            .split(/\n\s*\n/)
            .filter((part) => part.trim())
            .map((part) => reader.schema.nodes.quote!.create(null, reader.text(part.split('\n'))));
          return { node: nodes, lines: end - at };
        },
      },
    ],
    write: {
      quote: (node, writer) => `> ${writer.inline(node).replace(/\n/g, '\n> ')}`,
      callout: (node, writer) => `> ${writer.inline(node).replace(/\n/g, '\n> ')}`,
    },
  },
};

const boundary = (spec: NodeSpec): NodeSpec => ({
  group: 'block',
  atom: true,
  selectable: false,
  draggable: false,
  isolating: true,
  ...spec,
});

const inline = (tag: string): NodeSpec => ({
  content: 'inline*',
  group: 'block',
  defining: true,
  toDOM: () => [tag, 0],
});
const inWords = (node: Node, writer: { inline(node: Node): string }): string => writer.inline(node);

/** What a book has besides paragraphs, headings, lists and quotes. */
const carried: Extension = {
  name: 'carried',
  nodes: {
    callout: inline('aside'),
    /** Parts of a book that no other block can become. Each comes right after what it belongs to. */
    title: { ...inline('h1'), isolating: true },
    caption: { ...inline('figcaption'), isolating: true },
    cell: { ...inline('div'), isolating: true },
    /** A picture, a table and the like. The block itself is found by its id. */
    solid: boundary({
      attrs: { name: { default: '' } },
      toDOM: ({ attrs }) => ['figure', { contenteditable: 'false' }, String(attrs.name)],
    }),
    /** Between two sections of the book. */
    chapter: boundary({
      attrs: { section: { default: 1 } },
      toDOM: () => ['hr', { contenteditable: 'false' }],
    }),
    /** A mention or an equation in a line of text. */
    sealed: {
      inline: true,
      group: 'inline',
      atom: true,
      selectable: false,
      attrs: { run: { default: { text: '' } } },
      leafText: (node: Node) => (node.attrs.run as Inline).text,
      toDOM: ({ attrs }) => ['span', { contenteditable: 'false' }, (attrs.run as Inline).text],
    },
    code_block: {
      content: 'text*',
      group: 'block',
      code: true,
      marks: '',
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
      toDOM: () => ['pre', ['code', 0]],
    },
  },
  marks: Object.fromEntries(
    ['smallcaps', 'superscript', 'highlight'].map((name) => [
      name,
      { inclusive: false, toDOM: () => ['span', 0] as const },
    ]),
  ),
  markdown: {
    write: {
      solid: () => '',
      chapter: () => '',
      sealed: (node) => node.textContent,
      title: inWords,
      caption: inWords,
      cell: inWords,
      code_block: (node) => `\`\`\`\n${node.textContent}\n\`\`\``,
    },
  },
};

/** Tab keeps moving the focus on, and a check mark is set by the Writer. */
const flatList: Extension = {
  ...turning(list),
  keys: (context) => {
    const { Tab, 'Shift-Tab': back, ...others } = list.keys!(context);
    return others;
  },
};

/** Quotes, dashes and the ellipsis. The arrows that follow them in the kit's list are in few typefaces. */
const typographer: Extension = {
  ...smartInput,
  inputRules: (context) => smartInput.inputRules!(context).slice(0, 6),
};

/** The kit's steps are of about ten letters, and a hundred of them would be a paragraph. */
const STEPS = 1000;
const longHistory: Extension = {
  ...history,
  plugins: (context) => [
    history.plugins!(context)[0]!,
    { plugin: undoHistory({ depth: STEPS }), priority: 0 },
  ],
};

/** What is offered only where the source of the book takes everything that can be written. */
export function offered(apply: Apply): Extension {
  const turnInto = (kind: BlockKind | 'code') => (): boolean => {
    apply((draft) => toggleKind(draft, kind), 'Turn into');
    return true;
  };
  const does = (operation: (draft: Draft) => Draft, label: string) => (): boolean => {
    apply(operation, label);
    return true;
  };
  const inCell = (state: EditorState) => isIn(state, /^cell$/);
  const inList = (state: EditorState) => isIn(state, /^flat_list_item$/);
  const inText = (state: EditorState) => !isIn(state, /^(title|caption|cell|code_block)$/);
  /** Clears the line first, as the rest is done to the draft. */
  const line = (match: RegExp, operation: (draft: Draft) => Draft, label: string) =>
    new InputRule(match, (state, _match, start, end) => {
      const { parent } = state.selection.$from;
      if (ruleRefused(state, start, end) || !canTurn(state) || parent.content.size !== end - start)
        return null;
      queueMicrotask(() => apply(operation, label));
      return state.tr.delete(start, end);
    });
  return {
    name: 'offered',
    slashItems: () => [
      {
        id: 'callout',
        label: 'Callout',
        hint: '',
        words: 'aside note box',
        fits: canTurn,
        run: turnInto('callout'),
      },
      {
        id: 'code',
        label: 'Code',
        hint: '```',
        words: 'source program monospace',
        aliases: ['```'],
        fits: canTurn,
        run: turnInto('code'),
      },
      {
        id: 'divider',
        label: 'Divider',
        hint: '---',
        words: 'rule line separator hr',
        aliases: ['---'],
        fits: inText,
        run: does(insertDivider, 'Divider'),
      },
      {
        id: 'indent',
        label: 'Move in',
        hint: 'Tab',
        words: 'indent nest deeper',
        fits: inList,
        run: does((draft) => indent(draft, 1), 'Move in'),
      },
      {
        id: 'outdent',
        label: 'Move out',
        hint: '⇧Tab',
        words: 'outdent unnest',
        fits: (state) => inList(state) && depthOf(state.selection.$from.parent) > 0,
        run: does((draft) => indent(draft, -1), 'Move out'),
      },
      {
        id: 'row-below',
        label: 'Row below',
        hint: '',
        words: 'insert add table',
        fits: inCell,
        run: does((draft) => addRow(draft, true), 'Row below'),
      },
      {
        id: 'row-above',
        label: 'Row above',
        hint: '',
        words: 'insert add table',
        fits: inCell,
        run: does((draft) => addRow(draft, false), 'Row above'),
      },
      {
        id: 'row-delete',
        label: 'Delete row',
        hint: '',
        words: 'remove table',
        fits: inCell,
        run: does(removeRow, 'Delete row'),
      },
    ],
    inputRules: () => [
      line(/^```$/, (draft) => toggleKind(draft, 'code'), 'Turn into'),
      line(/^---$/, insertDivider, 'Divider'),
    ],
  };
}

/** The parts of the editor that every book has in common. They make its schema. */
export const KINDS: readonly Extension[] = [
  turning(paragraph),
  turning(heading),
  flatList,
  placed,
  turning(quote),
  carried,
  hardBreak,
  marks,
  link,
  typographer,
  longHistory,
  softKeyboard,
  clipboard,
  menus,
];
