import { verifyWebhookSignature } from '@notionhq/client';
import { WebhookVerificationError, type Worker } from '@notionhq/workers';
import { j } from '@notionhq/workers/schema-builder';
import { publishPage, type PublishResult } from './publish.ts';

/**
 * Names of the properties that a data source needs for its pages to be readable as books: one of type Files; and for
 * readers to be able to write in them, one of type Text.
 */
const properties = {
  book: process.env.BOOK_PROPERTY || 'Book',
  edits: process.env.EDITS_PROPERTY || 'Edits',
};

/** How long one run of `bindPages` keeps starting new pages, milliseconds. */
const budget = 40_000;

const events = new Set([
  'page.created',
  'page.content_updated',
  'page.undeleted',
  'page.locked',
  'page.unlocked',
]);
/** Sent for every change of a property, those that the Worker makes included, so only edits of readers count. */
const editEvent = 'page.properties_updated';

/**
 * Turns pages into books that the block can fetch. A block cannot read the body of a page, nor call its Worker, and
 * whatever it knows its viewers know too; so the token stays here, and the result travels through the page itself.
 */
export function addPageBooks(worker: Worker): void {
  worker.webhook('pageChanged', {
    title: 'Page changed',
    description: 'Receives page events from a Notion connection and publishes the page as a book.',
    execute: async (deliveries, { notion }) => {
      const secret = process.env.WEBHOOK_VERIFICATION_TOKEN;
      for (const { body, rawBody, headers } of deliveries) {
        if (!secret && typeof body.verification_token === 'string') {
          // Sent once, when the subscription is made, and to be entered in Notion by hand.
          console.log(`Verification token: ${body.verification_token}`);
          continue;
        }
        const signature = headers['x-notion-signature'];
        if (
          !secret ||
          !signature ||
          !(await verifyWebhookSignature({ body: rawBody, signature, verificationToken: secret }))
        )
          throw new WebhookVerificationError(
            'Not signed by Notion, or WEBHOOK_VERIFICATION_TOKEN is wrong',
          );
        const { type, entity } = body as { type?: string; entity?: { id: string; type: string } };
        const ifEdited = type === editEvent;
        if (!type || !(ifEdited || events.has(type)) || entity?.type !== 'page') continue;
        const result = await publishPage(notion, entity.id, properties, { ifEdited });
        console.log(`${entity.id}: ${result}`);
      }
    },
  });

  worker.tool('bindPages', {
    title: 'Bind pages',
    description:
      'Publishes every page of a data source as a book. Call again with the returned cursor until there is none.',
    schema: j.object({
      dataSource: j.string().describe('ID of the data source.'),
      cursor: j.string().describe('From the previous call; null to start.').nullable(),
    }),
    execute: async ({ dataSource, cursor }, { notion }) => {
      const results: Record<PublishResult | 'failed', number> = {
        published: 0,
        unchanged: 0,
        empty: 0,
        ignored: 0,
        failed: 0,
      };
      const end = Date.now() + budget;
      let next = cursor;
      do {
        const rows = await notion.dataSources.query({
          data_source_id: dataSource,
          // The time is looked at after each group, and a long novel takes several seconds.
          page_size: 5,
          start_cursor: next ?? undefined,
        });
        for (const { id } of rows.results) {
          try {
            results[await publishPage(notion, id, properties)]++;
          } catch (error) {
            results.failed++;
            console.error(`${id}: ${error instanceof Error ? error.message : error}`);
          }
        }
        next = rows.next_cursor;
      } while (next && Date.now() < end);
      return { ...results, cursor: next };
    },
  });
}
