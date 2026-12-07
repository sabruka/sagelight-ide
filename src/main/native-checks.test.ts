import { describe, expect, it } from 'vitest';
import { runNativeChecks } from './native-checks';

describe('native checks', () => {
  it('loads better-sqlite3, spawns a pty and resolves the Agent SDK', async () => {
    const checks = await runNativeChecks();

    expect(checks).toEqual({
      sqlite: { ok: true, detail: expect.stringMatching(/^sqlite \d+\.\d+/) },
      pty: { ok: true, detail: 'pty echoed sagelight-pty-ok' },
      agentSdk: { ok: true, detail: 'query() resolved' },
    });
  });
});
