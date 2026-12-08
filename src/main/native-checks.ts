// Load checks for the externals that cannot be bundled. No `electron` import, so Vitest can run them too.

export type CheckResult = { ok: true; detail: string } | { ok: false; error: string };

export async function check(run: () => string | Promise<string>): Promise<CheckResult> {
  try {
    return { ok: true, detail: await run() };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

export async function sqliteInMemory(): Promise<string> {
  const { default: Database } = await import('better-sqlite3');
  const db = new Database(':memory:');
  try {
    const row = db.prepare('select sqlite_version() as version').get() as { version: string };
    return `sqlite ${row.version}`;
  } finally {
    db.close();
  }
}

export async function agentSdkImport(): Promise<string> {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  if (typeof query !== 'function') throw new Error(`query is ${typeof query}`);
  return 'query() resolved';
}

export async function runNativeChecks(): Promise<Record<string, CheckResult>> {
  return {
    sqlite: await check(sqliteInMemory),
    agentSdk: await check(agentSdkImport),
  };
}
