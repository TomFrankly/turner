import { asRequest, canRewrite } from './edit-text.ts';
import { isOwnContent } from './convert.ts';
import { bodyOf, childrenOf, richText, type NotionBlock } from './notion.ts';

/** What the API returns of these blocks and takes back as it is. */
const FIELDS: Record<string, readonly string[]> = {
  paragraph: ['rich_text', 'color', 'icon'],
  heading_1: ['rich_text', 'color', 'is_toggleable'],
  heading_2: ['rich_text', 'color', 'is_toggleable'],
  heading_3: ['rich_text', 'color', 'is_toggleable'],
  heading_4: ['rich_text', 'color', 'is_toggleable'],
  bulleted_list_item: ['rich_text', 'color'],
  numbered_list_item: ['rich_text', 'color'],
  to_do: ['rich_text', 'color', 'checked'],
  toggle: ['rich_text', 'color'],
  quote: ['rich_text', 'color'],
  callout: ['rich_text', 'color', 'icon'],
  code: ['rich_text', 'caption', 'language'],
  equation: ['expression'],
  divider: [],
};

const ICONS = new Set(['emoji', 'external']);
/** Fields that say nothing with these values. */
const NOTHING: Record<string, unknown> = { list_start_index: 1, list_format: 'numbers' };

/**
 * A request for a block that is the same as this one, without what is inside it, as Notion has none to move blocks.
 * @returns `undefined` if something of the block would be lost
 */
export function requestFor(block: NotionBlock): Record<string, unknown> | undefined {
  const type = block.type ?? '';
  const fields = FIELDS[type];
  if (!fields || !isOwnContent(block)) return undefined;
  const body: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(bodyOf(block))) {
    if (name === 'children' || value === null || value === undefined) continue;
    if (NOTHING[name] === value) continue;
    if (!fields.includes(name)) return undefined;
    if (name === 'rich_text' || name === 'caption') {
      const items = richText(value);
      if (!canRewrite(items)) return undefined;
      body[name] = asRequest(items);
    } else if (name === 'icon') {
      const icon = value as Record<string, unknown>;
      const kind = icon.type as string;
      if (!ICONS.has(kind)) return undefined;
      body.icon = { type: kind, [kind]: icon[kind] };
    } else body[name] = value;
  }
  return { type, [type]: body };
}

/** Whether a block and all that is in it can be made again somewhere else, with nothing lost. */
export function canRebuild(block: NotionBlock, isCommented: (id: string) => boolean): boolean {
  const children = childrenOf(block);
  if (!block.id || isCommented(block.id) || requestFor(block) === undefined) return false;
  if (block.has_children && children.length === 0) return false;
  return children.every((child) => canRebuild(child, isCommented));
}
