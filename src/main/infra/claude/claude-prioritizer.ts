import { z } from 'zod';
import type { IntakeItem, ItemId, Priorities, PriorityFeedback, Ranking } from '@shared/domain';
import type { Prioritizer, RankingResult } from '../../domain/ports';
import { localDate, runValidated, type ClaudeSourceDeps } from './structured';

const FEEDBACK_LIMIT = 50;
const SUMMARY_CHARS = 300;

/** In the per-run prompt as well as prioritizer.md, because an owner's copy of the agent file never updates. */
const OWN_PRS =
  "The owner's own open PRs (kind github-pr, role author, draft false) weigh more than other items of the same urgency: they are the owner's work in flight. Among them, the oldest (createdAt) comes first.";

const outputSchema = z.object({
  rankings: z.array(
    z.object({
      id: z.string().describe("The item's id, unchanged"),
      rank: z.number().int().min(1),
      score: z.number().min(0).max(100),
      horizon: z.enum(['short', 'long']),
      rationale: z.string().min(1).describe('One short sentence naming the deciding fact'),
      priority: z
        .number()
        .int()
        .nullable()
        .describe('The number of the first owner priority the item fits; null when it fits none or there are none'),
    }),
  ),
});

type Proposed = z.infer<typeof outputSchema>['rankings'][number];

const NO_PRIORITIES: Priorities = { before: [], after: [] };

/**
 * Where an item stands against the owner's priority list: the `before` entries are tiers 0..b-1, everything the
 * algorithm orders is tier b, the `after` entries follow. The model numbers the entries 1..b+a, as the prompt lists them;
 * a number outside that counts as none.
 */
function tier({ priority }: Pick<Proposed, 'priority'>, { before, after }: Priorities): number {
  if (priority === null || priority < 1 || priority > before.length + after.length) return before.length;
  return priority <= before.length ? priority - 1 : priority;
}

/**
 * Keeps the model's order for the ids it got right (dropping unknown and repeated ids, renumbering 1..n), moved into
 * the owner's priority tiers, then appends every item it left out as "unranked".
 */
export function completeRankings(
  items: readonly IntakeItem[],
  proposed: readonly Proposed[],
  priorities: Priorities = NO_PRIORITIES,
): Map<ItemId, Ranking> {
  const pending = new Map(items.map((item) => [item.id as string, item.id]));
  const rankings = new Map<ItemId, Ranking>();
  const ordered = [...proposed].sort(
    (a, b) => tier(a, priorities) - tier(b, priorities) || a.rank - b.rank || b.score - a.score,
  );
  for (const { id, score, horizon, rationale } of ordered) {
    const itemId = pending.get(id);
    if (!itemId) continue;
    pending.delete(id);
    rankings.set(itemId, { rank: rankings.size + 1, score, horizon, rationale });
  }
  for (const itemId of pending.values()) {
    rankings.set(itemId, { rank: rankings.size + 1, score: 0, horizon: 'long', rationale: 'unranked' });
  }
  return rankings;
}

/** The newest active feedback, capped so the prompt stays bounded. */
const guidance = (feedback: readonly PriorityFeedback[]) =>
  feedback
    .filter((f) => f.active)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, FEEDBACK_LIMIT);

/** The owner's list, numbered for the `priority` answer, or the instruction to answer null when there is none. */
function prioritiesStep({ before, after }: Priorities): string {
  if (before.length + after.length === 0) {
    return 'The owner has no priority list: give every item "priority": null.';
  }
  const entries = [
    ...before.map((text, i) => `${i + 1}. ${text}`),
    '— Basic Prioritization Algorithm: everything that fits none of the priorities, ranked as usual —',
    ...after.map((text, i) => `${before.length + i + 1}. ${text}`),
  ];
  return `The owner's priority list, in order:
${entries.join('\n')}

For each item, give "priority": the number of the first priority above that the item fits, or null when it fits none. Judge the fit from the item's fields: a key, epic, repo, person, kind or topic the priority names. Items that fit a priority listed before the Basic Prioritization Algorithm rank above every other item, in the order of the list; items that fit one listed after it rank below every other item, in the order of the list. Rank items the usual way within each priority. When a priority decided an item's place, name it in the rationale.`;
}

function prompt(
  today: string,
  items: readonly IntakeItem[],
  feedback: readonly PriorityFeedback[],
  priorities: Priorities,
): string {
  const itemLines = items.map((item) => ({
    id: item.id,
    kind: item.kind,
    title: item.title,
    summary: item.summary.slice(0, SUMMARY_CHARS),
    workspace: item.workspaceKey,
    updatedAt: item.updatedAt,
    ...item.metadata,
  }));
  const feedbackLines = feedback.map((f) => ({
    direction: f.direction,
    reason: f.reason,
    at: f.createdAt,
    item: { kind: f.itemSnapshot.kind, title: f.itemSnapshot.title, ...f.itemSnapshot.metadata },
  }));
  return `Today is ${today}.

Items to rank (JSON):
${JSON.stringify(itemLines, null, 1)}

Owner feedback, newest first (JSON):
${JSON.stringify(feedbackLines, null, 1)}

${OWN_PRS}

${prioritiesStep(priorities)}

Rank every item. Answer with the structured output only.`;
}

/** Ranks with the owner-editable `prioritizer` agent and no tools. */
export class ClaudePrioritizer implements Prioritizer {
  constructor(private readonly deps: ClaudeSourceDeps) {}

  async rank(
    items: readonly IntakeItem[],
    feedback: readonly PriorityFeedback[],
    signal: AbortSignal,
  ): Promise<RankingResult> {
    if (items.length === 0) return { rankings: new Map(), rankedBy: 'claude' };
    const agent = this.deps.catalog.core('prioritizer');
    const { models, priorities } = this.deps.settings.get();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(this.deps.clock.now()), items, guidance(feedback), priorities),
        model: models.rank,
        allowedTools: [],
        maxTurns: 6,
        signal,
      },
      outputSchema,
    );
    return { rankings: completeRankings(items, output.rankings, priorities), rankedBy: 'claude' };
  }
}
