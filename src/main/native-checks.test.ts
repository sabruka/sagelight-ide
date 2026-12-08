import { describe, expect, it } from 'vitest';
import { runNativeChecks } from './native-checks';

describe('native checks', () => {
  it('loads better-sqlite3 and resolves the Agent SDK', async () => {
    const checks = await runNativeChecks();

    expect(checks).toEqual({
      sqlite: { ok: true, detail: expect.stringMatching(/^sqlite \d+\.\d+/) },
      agentSdk: { ok: true, detail: 'query() resolved' },
    });
  });
});
