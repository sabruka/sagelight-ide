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

export async function ptyEcho(): Promise<string> {
  const pty = await import('node-pty');
  const token = 'sagelight-pty-ok';
  const [file, args] =
    process.platform === 'win32' ? ['cmd.exe', ['/c', 'echo', token]] : ['/bin/sh', ['-c', `echo ${token}`]];
  return new Promise((resolve, reject) => {
    const proc = pty.spawn(file, args, { cols: 80, rows: 24 });
    let output = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`pty timed out, output: ${JSON.stringify(output)}`));
    }, 10_000);
    proc.onData((data) => (output += data));
    proc.onExit(({ exitCode }) => {
      clearTimeout(timer);
      if (exitCode === 0 && output.includes(token)) resolve(`pty echoed ${token}`);
      else reject(new Error(`pty exited ${exitCode}, output: ${JSON.stringify(output)}`));
    });
  });
}

export async function agentSdkImport(): Promise<string> {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  if (typeof query !== 'function') throw new Error(`query is ${typeof query}`);
  return 'query() resolved';
}

export async function runNativeChecks(): Promise<Record<string, CheckResult>> {
  return {
    sqlite: await check(sqliteInMemory),
    pty: await check(ptyEcho),
    agentSdk: await check(agentSdkImport),
  };
}
