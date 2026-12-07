/**
 * What one Claude refresh (Jira, Slack and alert scouts plus ranking) would cost at API prices, in US dollars.
 * Measured 2026-12-07 against the owner's connectors: Jira $0.31–0.45, Slack $0.20, ranking $0.28, and alerts $0.71,
 * which runs only once a team is set. The low end is a run without alerts; the high end is a run with them.
 * Money changes hands only with an API key; without one, the run counts toward the Claude plan's usage limits.
 */
export const CLAUDE_RUN_USD = { low: 0.8, high: 1.7 } as const;

const WORKDAY_MINUTES = 8 * 60;

const usd = (value: number) => `$${value.toFixed(2)}`;
const range = (runs: number) => `${usd(runs * CLAUDE_RUN_USD.low)}–${(runs * CLAUDE_RUN_USD.high).toFixed(2)}`;

/**
 * The note under the Claude auto-refresh setting. With an API key it is a bill in dollars; without one it is plan usage.
 * `minutes` is the auto-refresh interval, null for manual only.
 */
export function claudeUsageNote(hasApiKey: boolean, minutes: number | null): string {
  const runs = minutes === null ? null : Math.floor(WORKDAY_MINUTES / minutes);
  if (!hasApiKey) {
    const perDay = runs === null ? '' : ` · ${runs} runs per 8-hour day`;
    return `Uses your Claude plan's usage limits, not money${perDay}`;
  }
  const perDay = runs === null ? '' : ` · ${runs} runs ≈ ${range(runs)} per 8-hour day`;
  return `≈ ${range(1)} per run, billed to your API key${perDay}`;
}

/** "5 min", "2 h". */
export const formatMinutes = (minutes: number): string => (minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);
