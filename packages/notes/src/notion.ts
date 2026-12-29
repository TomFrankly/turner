/**
 * The parts of Notion's API objects that are read here. Every field is optional: responses differ between API
 * versions, and what a connection may not see is left out. Objects from Notion's own SDK can be passed as they are.
 */

export interface NotionBlock {
  id?: string;
  /** Such as `paragraph`; the block's contents are under the key of the same name. */
  type?: string;
  has_children?: boolean;
  in_trash?: boolean;
  archived?: boolean;
  /** Nested blocks. The API returns them separately; attach them here or in the block's contents. */
  children?: readonly NotionBlock[];
}

export interface NotionRichText {
  type?: string;
  plain_text?: string;
  href?: string | null;
  annotations?: NotionAnnotations;
  text?: { content?: string; link?: { url?: string } | null };
  equation?: { expression?: string };
  mention?: NotionMention;
}

export interface NotionAnnotations {
  bold?: boolean;
  italic?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  code?: boolean;
  /** Not in Notion, but Markdown can say it. */
  superscript?: boolean;
  color?: string;
}

export interface NotionMention {
  type?: string;
  date?: NotionDate | null;
  user?: NotionUser;
  page?: { id?: string };
  link_preview?: { url?: string };
  link_mention?: { href?: string; title?: string };
  custom_emoji?: { name?: string };
}

export interface NotionDate {
  start?: string;
  end?: string | null;
  time_zone?: string | null;
}

export interface NotionUser {
  id?: string;
  type?: string;
  name?: string | null;
}

export interface NotionFile {
  type?: string;
  name?: string;
  caption?: readonly NotionRichText[];
  external?: { url?: string };
  file?: { url?: string };
}

export interface NotionPage {
  id?: string;
  url?: string;
  created_time?: string;
  created_by?: NotionUser;
  cover?: NotionFile | null;
  icon?: NotionIcon | null;
  properties?: Readonly<Record<string, NotionProperty>>;
}

export interface NotionIcon extends NotionFile {
  emoji?: string;
}

/** A page property value. Its contents are under the key named by `type`. */
export interface NotionProperty {
  id?: string;
  type?: string;
}

/** Contents of the block types that hold text; a superset of what each one has. */
export interface BlockBody {
  rich_text?: readonly NotionRichText[];
  caption?: readonly NotionRichText[];
  children?: readonly NotionBlock[];
  icon?: NotionIcon | null;
  checked?: boolean;
  language?: string;
  url?: string;
  title?: string | readonly NotionRichText[];
  expression?: string;
  list_start_index?: number;
  has_column_header?: boolean;
  has_row_header?: boolean;
  table_width?: number;
  merged_cells?: readonly unknown[];
  cells?: readonly (readonly NotionRichText[])[];
  synced_from?: { block_id?: string } | null;
  block_type?: string;
  alt?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a block or property holds under the key of its type; an empty object if that is missing. */
export function bodyOf(block: NotionBlock): BlockBody {
  const body = (block as Record<string, unknown>)[block.type ?? ''];
  return isObject(body) ? body : {};
}

export function childrenOf(block: NotionBlock): readonly NotionBlock[] {
  if (Array.isArray(block.children)) return block.children.filter(isObject);
  // In meeting notes, `children` holds the ids of the parts instead.
  const own: unknown = bodyOf(block).children;
  return Array.isArray(own) ? own.filter(isObject) : [];
}

export const richText = (value: unknown): readonly NotionRichText[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

/** Ids are written with and without hyphens. */
export const bareId = (id: string | undefined): string => (id ?? '').replaceAll('-', '');
