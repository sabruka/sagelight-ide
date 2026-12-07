/**
 * What one Claude refresh (Jira + Slack scouts plus ranking) costs, in US dollars.
 * Measured 2026-12-07 against the owner's connectors: Jira $0.31–0.45, Slack $0.20, ranking $0.28.
 */
export const CLAUDE_RUN_USD = { low: 0.8, high: 0.95 } as const;

const WORKDAY_MINUTES = 8 * 60;

const usd = (value: number) => `$${value.toFixed(2)}`;

export const runCostLabel = `≈ ${usd(CLAUDE_RUN_USD.low)}–${CLAUDE_RUN_USD.high.toFixed(2)} per run`;

/** "16 runs ≈ $7.20–11.20 per 8-hour day" for an auto-refresh every `minutes`. */
export function workdayCostLabel(minutes: number): string {
  const runs = Math.floor(WORKDAY_MINUTES / minutes);
  return `${runs} runs ≈ ${usd(runs * CLAUDE_RUN_USD.low)}–${(runs * CLAUDE_RUN_USD.high).toFixed(2)} per 8-hour day`;
}

/** "5 min", "2 h". */
export const formatMinutes = (minutes: number): string => (minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);
