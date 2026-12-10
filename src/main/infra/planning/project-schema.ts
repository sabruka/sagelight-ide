import { z } from 'zod';
import type { IsoDate } from '@shared/domain';
import { DETECTORS, EPIC_KEY, LINK_KINDS, PLAN_LIMITS, PLAN_STATES, type PlanProject } from '@shared/planning';

const isoDate = z.string().min(1).max(40) as unknown as z.ZodType<IsoDate>;
const url = z.string().min(1).max(PLAN_LIMITS.url);
const status = z.string().max(PLAN_LIMITS.status);
const words = z.array(z.string().max(100)).max(100);
const category = z.enum(['new', 'indeterminate', 'done']).nullable();

function read<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion('status', [
    z.object({ status: z.literal('unread') }),
    z.object({ status: z.literal('ok'), at: isoDate, value }),
    z.object({ status: z.literal('error'), at: isoDate, message: z.string().max(PLAN_LIMITS.message) }),
  ]);
}

const prdFacts = z.object({
  title: z.string().nullable(),
  status: status.nullable(),
  epicKey: z.string().nullable(),
  jiraProject: z.string().nullable(),
  rfcLinks: z.array(url),
  designLinks: z.array(url),
});
const rfcFacts = z.object({ title: z.string(), status: status.nullable(), links: z.array(url) });
const epicFacts = z.object({
  key: z.string(),
  summary: z.string(),
  status,
  category,
  flagged: z.boolean(),
  links: z.array(url),
  children: z.array(
    z.object({ key: z.string(), summary: z.string(), status, category, labels: z.array(z.string()) }),
  ),
});

const nodeId = z.string().min(1).max(64);
const state = z.enum(PLAN_STATES);

/** A project file as Sagelight writes it. A file that fails this is not shown, and never overwritten. */
export const projectSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(200),
  epicKey: z.string().regex(EPIC_KEY).nullable(),
  links: z.object({ prd: url.nullable(), rfc: url.nullable(), design: z.array(url).max(50) }),
  nodes: z
    .array(
      z.object({
        id: nodeId,
        label: z.string().min(1).max(60),
        x: z.number().finite(),
        y: z.number().finite(),
        detector: z.enum(DETECTORS),
        words: z.record(z.string(), words),
        after: nodeId.nullable().optional(),
        link: z.enum(LINK_KINDS).optional(),
        initial: state.optional(),
      }),
    )
    .max(100),
  edges: z.array(z.object({ from: nodeId, to: nodeId })).max(500),
  status: z.record(
    nodeId,
    z.object({
      state,
      since: isoDate,
      detected: state.nullable(),
      manual: state.nullable(),
      why: z.string().max(PLAN_LIMITS.why),
    }),
  ),
  reads: z.object({ prd: read(prdFacts), rfc: read(rfcFacts), epic: read(epicFacts) }),
  dismissed: z.array(url).max(500),
  createdAt: isoDate,
  updatedAt: isoDate,
}) satisfies z.ZodType<PlanProject>;

/** Enough of a file to list it. */
export const summarySchema = z.object({
  version: z.literal(1),
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(200),
  epicKey: z.string().regex(EPIC_KEY).nullable(),
});
