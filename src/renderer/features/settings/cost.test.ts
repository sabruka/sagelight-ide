import { describe, expect, it } from 'vitest';
import { formatMinutes, runCostLabel, workdayCostLabel } from './cost';

describe('Claude auto-refresh cost note', () => {
  it('states the per-run range', () => {
    expect(runCostLabel).toBe('≈ $0.80–0.95 per run');
  });

  it('multiplies by the runs in an 8-hour day', () => {
    expect(workdayCostLabel(30)).toBe('16 runs ≈ $12.80–15.20 per 8-hour day');
    expect(workdayCostLabel(240)).toBe('2 runs ≈ $1.60–1.90 per 8-hour day');
  });

  it('counts only whole runs', () => {
    expect(workdayCostLabel(45)).toBe('10 runs ≈ $8.00–9.50 per 8-hour day');
  });
});

describe('formatMinutes', () => {
  it('uses hours for whole hours', () => {
    expect([5, 45, 60, 120].map(formatMinutes)).toEqual(['5 min', '45 min', '1 h', '2 h']);
  });
});
