import { APIResponseError, Client } from '@notionhq/client';
import type { Schema } from './properties.ts';

/** Something that a person has to decide or set right. */
export class Refusal extends Error {}

export interface Source {
  id: string;
  schema: Schema;
}

/** Opens a data source by its own ID, or by that of a database that has no other. */
export async function openSource(notion: Client, id: string): Promise<Source> {
  let source;
  try {
    source = await notion.dataSources.retrieve({ data_source_id: id });
  } catch (error) {
    if (!(error instanceof APIResponseError) || error.code !== 'object_not_found') throw error;
    const database = await notion.databases.retrieve({ database_id: id });
    const sources = 'data_sources' in database ? database.data_sources : [];
    if (sources.length !== 1)
      throw new Refusal(
        `This database has ${sources.length} data sources: ${sources.map((s) => `${s.name} ${s.id}`).join(', ')}`,
      );
    source = await notion.dataSources.retrieve({ data_source_id: sources[0]!.id });
  }
  return { id: source.id, schema: source.properties as Schema };
}

/** Whether a failure concerns the connection or the workspace, and not one page. */
export const endsAll = (error: unknown): boolean =>
  error instanceof APIResponseError &&
  ['unauthorized', 'restricted_resource', 'rate_limited', 'service_overload'].includes(error.code);

/** Notion may ask for a longer pause than the client would wait by itself. */
export const connect = (auth: string): Client =>
  new Client({ auth, retry: { maxRetries: 8, maxRetryDelayMs: 10 * 60_000 }, timeoutMs: 120_000 });

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
