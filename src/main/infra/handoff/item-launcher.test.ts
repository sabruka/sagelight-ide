import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATUS_LINE_PREFIXES, type IntakeItem, type IsoDate, type ItemId, type TerminalId } from '@shared/domain';
import { NodePtyHost, type Launch } from '../pty/node-pty-host';
import { planLaunch, type LaunchContext } from '../sessions/launch';
import { ItemLauncher, type ItemLauncherDeps } from './item-launcher';
import type { Worktrees } from './worktrees';

const DANGEROUS = '$(rm -rf ~)';
const id = 'term-1' as TerminalId;

let root: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-launch-')));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const item = (overrides: Partial<IntakeItem> = {}): IntakeItem => ({
  id: 'github-pr:o/r#7' as ItemId,
  kind: 'github-pr',
  sourceId: 'github',
  externalId: 'o/r#7',
  title: 'Fix login timeout',
  summary: 'Login times out after 5s.',
  url: 'https://github.com/o/r/pull/7',
  workspaceKey: 'o/r',
  metadata: { ci: 'failing' },
  updatedAt: '2026-12-07T10:00:00.000Z' as IsoDate,
  fingerprint: 'f',
  ...overrides,
});

function launcher(target: IntakeItem | null, overrides: Partial<ItemLauncherDeps> = {}) {
  const worktrees: Worktrees = {
    addForPr: vi.fn(async (repoDir: string, path: string) => ({ repoDir, path })),
    removeIfClean: vi.fn(async () => true),
  };
  const deps: ItemLauncherDeps = {
    items: { get: () => target },
    folders: { folderFor: async () => join(root, 'repo') },
    worktrees,
    briefsDir: join(root, 'briefs'),
    worktreesDir: join(root, 'worktrees'),
    ...overrides,
  };
  return { launcher: new ItemLauncher(deps), worktrees };
}

/** Runs a launch in a real pty and returns everything it printed. */
function runInPty(launch: Launch): Promise<string> {
  const pty = new NodePtyHost().spawn(launch);
  let output = '';
  pty.onData((data) => (output += data));
  return new Promise((resolve) => pty.onExit(() => resolve(output)));
}

describe('briefs', () => {
  it(`delivers ${DANGEROUS} to Claude verbatim, with no shell involved`, async () => {
    const home = join(root, 'home');
    mkdirSync(home);
    writeFileSync(join(home, 'canary'), 'still here');
    // Stands in for claude: prints the brief its prompt names.
    const fakeClaude = join(root, 'claude');
    writeFileSync(
      fakeClaude,
      [
        '#!/usr/bin/env node',
        'const path = /^Read the brief in (.+) and follow it\\.$/.exec(process.argv.at(-1))[1];',
        "process.stdout.write(require('node:fs').readFileSync(path, 'utf8'));",
      ].join('\n'),
    );
    chmodSync(fakeClaude, 0o755);
    const target = item({ title: DANGEROUS, summary: `Run \`${DANGEROUS}\`; rm -rf ~ && echo pwned` });

    const prepared = await launcher(target).launcher.prepare(id, target.id, 'investigate');
    const context: LaunchContext = {
      platform: process.platform,
      env: { ...(process.env as Record<string, string>), HOME: home },
      claudeBinary: fakeClaude,
      hookSettingsFile: join(root, 'hooks.json'),
      eventsDir: join(root, 'events'),
      agent: () => {
        throw new Error('no agents');
      },
    };
    const launch = planLaunch(
      { id, profile: { kind: 'claude', prompt: prepared!.prompt }, cwd: home, cols: 200, rows: 40, claudeArgs: [] },
      context,
    );

    expect(launch.file).toBe(fakeClaude);
    expect(launch.args.join('\n')).not.toContain('rm -rf');
    const output = await runInPty(launch);
    expect(output).toContain(`# Investigate: ${DANGEROUS}`);
    expect(output).toContain(`Run \`${DANGEROUS}\`; rm -rf ~ && echo pwned`);
    expect(existsSync(join(home, 'canary'))).toBe(true);
  });

  it('asks for a final status line with every prefix', async () => {
    const target = item();
    const prepared = await launcher(target).launcher.prepare(id, target.id, 'open');
    const brief = readFileSync(join(root, 'briefs', `${id}.md`), 'utf8');

    expect(prepared!.prompt).toBe(`Read the brief in ${join(root, 'briefs', `${id}.md`)} and follow it.`);
    for (const prefix of STATUS_LINE_PREFIXES) expect(brief).toContain(`- \`${prefix}:\``);
  });
});

describe('ItemLauncher', () => {
  it('investigates read-only in the repo folder', async () => {
    const target = item({ kind: 'jira', sourceId: 'jira', workspaceKey: 'PLAT' });
    const { launcher: items, worktrees } = launcher(target);

    expect(await items.prepare(id, target.id, 'investigate')).toMatchObject({
      title: 'Investigate: Fix login timeout',
      cwd: join(root, 'repo'),
      handoff: 'investigate',
      worktree: null,
      claudeArgs: [
        '--disallowedTools=Edit,Write,NotebookEdit,Bash(git commit:*),Bash(git push:*),Bash(gh pr comment:*),Bash(gh pr review:*),Bash(gh pr merge:*),Bash(gh pr close:*),Bash(gh pr reopen:*)',
      ],
    });
    expect(worktrees.addForPr).not.toHaveBeenCalled();
  });

  it.each(['review', 'fix-checks'] as const)('runs %s in a fresh worktree on the PR', async (kind) => {
    const target = item();
    const { launcher: items, worktrees } = launcher(target);
    const path = join(root, 'worktrees', id);

    expect(await items.prepare(id, target.id, kind)).toMatchObject({
      cwd: path,
      handoff: kind,
      worktree: { repoDir: join(root, 'repo'), path },
      claudeArgs: [
        '--disallowedTools=Bash(git commit:*),Bash(git push:*),Bash(gh pr comment:*),Bash(gh pr review:*),Bash(gh pr merge:*),Bash(gh pr close:*),Bash(gh pr reopen:*)',
      ],
    });
    expect(worktrees.addForPr).toHaveBeenCalledWith(join(root, 'repo'), path, target.url);
  });

  it('refuses worktree hand-offs on anything but a PR', async () => {
    const target = item({ kind: 'github-issue' });
    await expect(launcher(target).launcher.prepare(id, target.id, 'review')).rejects.toThrow(
      'Review needs a GitHub PR',
    );
  });

  it('returns null without writing a brief when the owner cancels the folder picker', async () => {
    const target = item();
    const { launcher: items } = launcher(target, { folders: { folderFor: async () => null } });

    expect(await items.prepare(id, target.id, 'open')).toBeNull();
    expect(existsSync(join(root, 'briefs'))).toBe(false);
  });

  it('fails clearly for an unknown item', async () => {
    await expect(launcher(null).launcher.prepare(id, 'jira:X-1' as ItemId, 'open')).rejects.toThrow(
      'no Intake item jira:X-1',
    );
  });
});
