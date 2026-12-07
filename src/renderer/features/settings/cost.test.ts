import { describe, expect, it } from 'vitest';
import { claudeUsageNote, formatMinutes } from './cost';

describe('Claude auto-refresh usage note', () => {
  it('speaks of plan usage, not money, without an API key', () => {
    expect(claudeUsageNote(false, null)).toBe("Uses your Claude plan's usage limits, not money");
    expect(claudeUsageNote(false, 30)).toBe("Uses your Claude plan's usage limits, not money · 16 runs per 8-hour day");
  });

  it('states the per-run price with an API key', () => {
    expect(claudeUsageNote(true, null)).toBe('≈ $0.80–1.70 per run, billed to your API key');
  });

  it('multiplies the price by the whole runs in an 8-hour day', () => {
    expect(claudeUsageNote(true, 30)).toBe(
      '≈ $0.80–1.70 per run, billed to your API key · 16 runs ≈ $12.80–27.20 per 8-hour day',
    );
    expect(claudeUsageNote(true, 45)).toBe(
      '≈ $0.80–1.70 per run, billed to your API key · 10 runs ≈ $8.00–17.00 per 8-hour day',
    );
  });
});

describe('formatMinutes', () => {
  it('uses hours for whole hours', () => {
    expect([5, 45, 60, 120].map(formatMinutes)).toEqual(['5 min', '45 min', '1 h', '2 h']);
  });
});
