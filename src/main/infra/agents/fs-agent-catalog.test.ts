import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentFile } from '@shared/domain';
import { InMemorySettingsStore } from '../settings/in-memory-settings-store';
import { FsAgentCatalog } from './fs-agent-catalog';

const bundledDir = resolve(import.meta.dirname, '../../../../resources/agents');
const reviewer = '---\nname: reviewer\ndescription: Reviews pull requests.\ntools: Read, Grep\n---\nYou review code.\n';

let userDataDir: string;
let agentsDir: string;
const open: FsAgentCatalog[] = [];

function catalogFor(settings = new InMemorySettingsStore()): FsAgentCatalog {
  const catalog = new FsAgentCatalog({ settings, userDataDir, bundledDir });
  open.push(catalog);
  return catalog;
}

beforeEach(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'sagelight-agents-'));
  agentsDir = join(userDataDir, 'agents');
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((catalog) => catalog.close()));
  rmSync(userDataDir, { recursive: true, force: true });
});

describe('FsAgentCatalog', () => {
  it('seeds the bundled agents into <userData>/agents', () => {
    const catalog = catalogFor();

    expect(catalog.dir).toBe(agentsDir);
    expect(catalog.list().map((file) => [file.fileName, file.valid])).toEqual([
      ['alert-scout.md', true],
      ['jira-scout.md', true],
      ['prioritizer.md', true],
      ['slack-scout.md', true],
    ]);
  });

  it('never overwrites an existing file when seeding', () => {
    mkdirSync(agentsDir);
    writeFileSync(join(agentsDir, 'prioritizer.md'), 'my own prioritizer');

    catalogFor();
    catalogFor();

    expect(readFileSync(join(agentsDir, 'prioritizer.md'), 'utf8')).toBe('my own prioritizer');
    expect(existsSync(join(agentsDir, 'jira-scout.md'))).toBe(true);
  });

  it("falls back to the bundled core agent when the owner's file is invalid", () => {
    mkdirSync(agentsDir);
    writeFileSync(join(agentsDir, 'prioritizer.md'), 'no front matter here');
    const catalog = catalogFor();

    expect(catalog.list().find((file) => file.fileName === 'prioritizer.md')?.valid).toBe(false);
    expect(catalog.core('prioritizer').description).toBe(
      "Ranks the owner's Jira, Slack, GitHub and on-call alert items into one prioritized inbox.",
    );
  });

  it("prefers the owner's valid core agent", () => {
    const catalog = catalogFor();
    catalog.save('prioritizer.md', '---\nname: prioritizer\ndescription: Mine.\n---\nRank my way.');

    expect(catalog.core('prioritizer')).toMatchObject({ description: 'Mine.', prompt: 'Rank my way.' });
  });

  it.each(['../x.md', 'x.txt'])('refuses the file name %s', (fileName) => {
    const catalog = catalogFor();

    expect(() => catalog.save(fileName, reviewer)).toThrow(/invalid agent file name/);
    expect(() => catalog.remove(fileName)).toThrow(/invalid agent file name/);
    expect(existsSync(join(userDataDir, 'x.md'))).toBe(false);
    expect(existsSync(join(agentsDir, 'x.txt'))).toBe(false);
  });

  it('saves and removes files, and lists only non-core valid agents as extras', () => {
    const catalog = catalogFor();

    const saved = catalog.save('reviewer.md', reviewer);
    catalog.save('broken.md', 'oops');

    expect(saved).toMatchObject({ valid: true, path: join(agentsDir, 'reviewer.md') });
    expect(readFileSync(join(agentsDir, 'reviewer.md'), 'utf8')).toBe(reviewer);
    expect(catalog.extras().map((agent) => agent.name)).toEqual(['reviewer']);

    catalog.remove('reviewer.md');

    expect(existsSync(join(agentsDir, 'reviewer.md'))).toBe(false);
    expect(catalog.list().map((file) => file.fileName)).not.toContain('reviewer.md');
  });

  it('picks up an edit made outside the app', async () => {
    const catalog = catalogFor();
    await catalog.whenWatching();
    const seen: Array<readonly AgentFile[]> = [];
    catalog.onChanged((agents) => seen.push(agents));

    writeFileSync(join(agentsDir, 'reviewer.md'), reviewer);

    await vi.waitFor(() => expect(seen.at(-1)?.find((file) => file.fileName === 'reviewer.md')?.valid).toBe(true), {
      timeout: 5000,
    });
    expect(catalog.extras().map((agent) => agent.name)).toEqual(['reviewer']);
  });

  it('uses and follows the agents folder from settings', () => {
    const settings = new InMemorySettingsStore({ agentsDir: join(userDataDir, 'repo') });
    const catalog = catalogFor(settings);

    expect(catalog.dir).toBe(join(userDataDir, 'repo'));
    expect(existsSync(join(userDataDir, 'repo', 'prioritizer.md'))).toBe(true);

    settings.update({ agentsDir: join(userDataDir, 'other') });
    catalog.save('reviewer.md', reviewer);

    expect(existsSync(join(userDataDir, 'other', 'reviewer.md'))).toBe(true);
    expect(catalog.list()).toHaveLength(5);
  });
});
