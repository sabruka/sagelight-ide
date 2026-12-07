import type { ItemPurpose } from './briefs';

// Prefix patterns block the plain forms of these commands; the brief forbids the rest. Claude still asks the owner
// before any other Bash command unless the owner's own settings allow it.
const EXTERNAL_WRITES = [
  'Bash(git commit:*)',
  'Bash(git push:*)',
  'Bash(gh pr comment:*)',
  'Bash(gh pr review:*)',
  'Bash(gh pr merge:*)',
  'Bash(gh pr close:*)',
  'Bash(gh pr reopen:*)',
];
const EDITS = ['Edit', 'Write', 'NotebookEdit'];

const disallow = (tools: readonly string[]): string => `--disallowedTools=${tools.join(',')}`;

/**
 * Claude CLI flags per purpose, in `--flag=value` form so a variadic flag cannot swallow the prompt.
 * Applied again on resume, since `--resume` does not keep the flags a session started with.
 */
export const CLAUDE_FLAGS: Readonly<Record<ItemPurpose, readonly string[]>> = {
  open: [],
  investigate: [disallow([...EDITS, ...EXTERNAL_WRITES])],
  review: [disallow(EXTERNAL_WRITES)],
  'fix-checks': [disallow(EXTERNAL_WRITES)],
};
