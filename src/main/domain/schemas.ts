// zod parsers for shared domain types, used where they cross a boundary (database rows, IPC arguments).

import { z } from 'zod';
import { ITEM_KINDS, SOURCE_IDS, type FeedbackId, type IsoDate, type ItemId } from '@shared/domain';

export const isoDateSchema = z.custom<IsoDate>(
  (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value)),
  'expected an ISO date',
);

/** Any parseable date, rewritten as UTC `toISOString()` so stored instants compare correctly as strings. */
export const instantSchema = isoDateSchema.transform((value) => new Date(value).toISOString() as IsoDate);

export const itemIdSchema = z.custom<ItemId>(
  (value) => typeof value === 'string' && /^[a-z-]+:.+/.test(value),
  'expected an item id',
);

export const feedbackIdSchema = z.custom<FeedbackId>(
  (value) => typeof value === 'string' && value !== '',
  'expected a feedback id',
);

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

/** A source missing from a stored run (one added since it was saved) reads as idle. */
const storedStatus = sourceStatusSchema.default({ state: 'idle' });

export const sourcesSchema = z.object({
  jira: storedStatus,
  slack: storedStatus,
  github: storedStatus,
  alerts: storedStatus,
});
