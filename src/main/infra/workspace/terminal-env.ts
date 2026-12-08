/**
 * The environment a Workspace terminal starts with: the owner's, minus what marks Sagelight itself as running inside a
 * Claude Code session (in development it is), which would make the Claude it opens refuse to start.
 */
export function terminalEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) continue;
    env[key] = value;
  }
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
}
