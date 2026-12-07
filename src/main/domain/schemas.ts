// zod parsers for shared domain types, used where they cross a boundary (database rows, IPC arguments).

import { z } from 'zod';
import { ITEM_KINDS, type IsoDate, type ItemId, type SourceId } from '@shared/domain';

export const isoDateSchema = z.custom<IsoDate>(
  (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value)),
  'expected an ISO date',
);

export const itemIdSchema = z.custom<ItemId>(
  (value) => typeof value === 'string' && /^[a-z-]+:.+/.test(value),
  'expected an item id',
);

const SOURCE_IDS = ['jira', 'slack', 'github'] as const satisfies readonly SourceId[];

const metadataSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));

export const inboxItemSchema = z.object({
  id: itemIdSchema,
  kind: z.enum(ITEM_KINDS),
  sourceId: z.enum(SOURCE_IDS),
  externalId: z.string(),
  title: z.string(),
  summary: z.string(),
  url: z.string(),
  workspaceKey: z.string().nullable(),
  metadata: metadataSchema,
  updatedAt: isoDateSchema,
  fingerprint: z.string(),
});

export const itemSnapshotSchema = inboxItemSchema.pick({ kind: true, title: true, metadata: true });

const sourceStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('idle') }),
  z.object({ state: z.literal('running'), startedAt: isoDateSchema }),
  z.object({ state: z.literal('ok'), finishedAt: isoDateSchema, count: z.number() }),
  z.object({ state: z.literal('error'), finishedAt: isoDateSchema, message: z.string() }),
  z.object({ state: z.literal('needs-setup'), hint: z.string() }),
]);

export const sourcesSchema = z.object({
  jira: sourceStatusSchema,
  slack: sourceStatusSchema,
  github: sourceStatusSchema,
});
