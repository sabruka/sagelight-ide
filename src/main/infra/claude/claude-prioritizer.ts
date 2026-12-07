import { z } from 'zod';
import type { IntakeItem, ItemId, PriorityFeedback, Ranking } from '@shared/domain';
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
    }),
  ),
});

type Proposed = z.infer<typeof outputSchema>['rankings'][number];

/**
 * Keeps the model's order for the ids it got right (dropping unknown and repeated ids, renumbering 1..n), then
 * appends every item it left out as "unranked".
 */
export function completeRankings(items: readonly IntakeItem[], proposed: readonly Proposed[]): Map<ItemId, Ranking> {
  const pending = new Map(items.map((item) => [item.id as string, item.id]));
  const rankings = new Map<ItemId, Ranking>();
  const ordered = [...proposed].sort((a, b) => a.rank - b.rank || b.score - a.score);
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

function prompt(today: string, items: readonly IntakeItem[], feedback: readonly PriorityFeedback[]): string {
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
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(this.deps.clock.now()), items, guidance(feedback)),
        model: this.deps.settings.get().models.rank,
        allowedTools: [],
        maxTurns: 6,
        signal,
      },
      outputSchema,
    );
    return { rankings: completeRankings(items, output.rankings), rankedBy: 'claude' };
  }
}
