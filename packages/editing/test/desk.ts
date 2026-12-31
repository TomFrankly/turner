import {
  blockIdsPlugin,
  buildEditor,
  EditorState,
  type EditorView,
  type Extension,
  looksLikeMarkdown,
  redo,
  runSlash,
  type Schema,
  slashMatches,
  textToBlocks,
  type Transaction,
  toggle,
  undo,
} from '@parasolui/editor';
import { takesAll, temporaryId } from '../src/document.ts';
import type { Draft, Piece } from '../src/draft.ts';
import { Bridge } from '../src/engine/bridge.ts';
import { become, settling } from '../src/engine/changes.ts';
import { KINDS, offered } from '../src/engine/kinds.ts';
import { piecesOf } from '../src/engine/paste.ts';

/** The editor as it is behind the pages, without the browser's part of it. */
export class Desk {
  readonly bridge: Bridge;
  state: EditorState;
  readonly #view: EditorView;

  constructor(draft: Draft) {
    let bridge!: Bridge;
    const pages: Extension = {
      name: 'pages',
      plugins: ({ schema }: { schema: Schema }) => {
        bridge = new Bridge(schema, draft.document);
        return [
          { plugin: blockIdsPlugin(temporaryId), priority: -950 },
          { plugin: settling(bridge), priority: -960 },
        ];
      },
    };
    const { plugins } = buildEditor(
      [
        ...KINDS,
        pages,
        ...(takesAll(draft.document) ? [offered((operation) => this.apply(operation))] : []),
      ],
      {} as never,
    );
    this.bridge = bridge;
    this.state = EditorState.create({
      doc: bridge.nodeOf(draft.document),
      plugins: plugins.map(({ plugin }) => plugin),
    });
    const dispatch = (transaction: Transaction) => {
      this.state = this.state.apply(transaction);
    };
    const desk = this;
    this.#view = {
      get state() {
        return desk.state;
      },
      composing: false,
      dispatch,
      focus() {},
    } as unknown as EditorView;
    this.apply(() => draft);
  }

  get draft(): Draft {
    const { doc, selection } = this.state;
    return {
      document: this.bridge.documentOf(doc),
      selection: {
        anchor: this.bridge.placeOf(doc, selection.anchor)!,
        focus: this.bridge.placeOf(doc, selection.head)!,
      },
    };
  }

  apply(operation: (draft: Draft) => Draft, label: string | null = 'Edit'): this {
    const before = this.draft;
    const after = operation(before);
    if (after !== before) this.#view.dispatch(become(this.state, this.bridge, after, label));
    return this;
  }

  type(words: string): this {
    for (const character of words) {
      const { from, to } = this.state.selection;
      const taken = this.state.plugins.some((plugin) =>
        plugin.props.handleTextInput?.call(plugin, this.#view, from, to, character, () =>
          this.state.tr.insertText(character, from, to),
        ),
      );
      if (!taken) this.#view.dispatch(this.state.tr.insertText(character, from, to));
    }
    return this;
  }

  toggle(mark: Parameters<typeof toggle>[0]): this {
    toggle(mark)(this.state, this.#view.dispatch, this.#view);
    return this;
  }

  /** What a browser does with a selection that the editor lets it delete. */
  deleteSelection(): this {
    this.#view.dispatch(this.state.tr.deleteSelection());
    return this;
  }

  /** Takes the first of what the list after a slash has for these letters. */
  slash(query: string): boolean {
    const to = this.state.selection.from;
    const slash = { kind: 'block', query, from: to - query.length - 1, to } as never;
    const [item] = slashMatches(this.state, query, slash);
    if (item) runSlash(this.#view, slash, item);
    return Boolean(item);
  }

  slashLabels(query: string): string[] {
    return slashMatches(this.state, query).map(({ label }) => label);
  }

  undo(): this {
    undo(this.state, this.#view.dispatch);
    return this;
  }

  redo(): this {
    redo(this.state, this.#view.dispatch);
    return this;
  }

  read(markdown: string): Piece[] {
    if (!looksLikeMarkdown(markdown)) throw new Error('Plain text');
    return piecesOf(this.bridge, textToBlocks(markdown, this.bridge.schema)!);
  }
}
