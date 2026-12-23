// A fake `claude` for specs that send messages into a Workspace session. It runs in the Space's real terminal, fires the
// hooks Sagelight hands it through `--settings`, and logs its argv and every line it reads to a JSON-lines file.

import { existsSync, readFileSync } from 'node:fs';

/** Logs its argv, fires SessionStart, then logs and answers each line it reads between UserPromptSubmit and Stop. */
export const fakeClaude = (log: string) => `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
const { execSync } = require('node:child_process');
const readline = require('node:readline');
const args = process.argv.slice(2);
const at = args.indexOf('--settings');
const settings = at >= 0 ? JSON.parse(args[at + 1]) : { hooks: {} };
const log = (entry) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(entry) + '\\n');
const fire = (event) => {
  for (const group of settings.hooks[event] ?? [])
    for (const hook of group.hooks)
      execSync(hook.command, { input: JSON.stringify({ hook_event_name: event }), shell: '/bin/sh' });
};
log({ argv: args.filter((_, i) => i !== at && i !== at + 1) });
console.log('fake-claude started');
fire('SessionStart');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  fire('UserPromptSubmit');
  log({ line });
  console.log('you said ' + line);
  fire('Stop');
});
`;

/** What each fake Claude logged to `log`: its argv as it started, and each line it read. */
export const loggedBy = (log: string): Array<{ argv?: string[]; line?: string }> =>
  existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { argv?: string[]; line?: string })
    : [];
