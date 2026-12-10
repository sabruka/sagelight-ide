import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsAgentCatalog } from './fs-agent-catalog';

const bundledDir = resolve(import.meta.dirname, '../../../../resources/agents');
const reviewer = '---\nname: reviewer\ndescription: Reviews pull requests.\ntools: Read, Grep\n---\nYou review code.\n';

/** A copy of the bundled folder, so a test can edit it. */
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sagelight-agents-'));
  cpSync(bundledDir, dir, { recursive: true });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('FsAgentCatalog', () => {
  it('lists the agents shipped in resources/agents', () => {
    const catalog = new FsAgentCatalog(bundledDir);

    expect(catalog.list().map((file) => [file.fileName, file.valid, file.path])).toEqual([
      ['alert-scout.md', true, join(bundledDir, 'alert-scout.md')],
      ['intake-assistant.md', true, join(bundledDir, 'intake-assistant.md')],
      ['jira-scout.md', true, join(bundledDir, 'jira-scout.md')],
      ['launch-planner.md', true, join(bundledDir, 'launch-planner.md')],
      ['planning-jira.md', true, join(bundledDir, 'planning-jira.md')],
      ['prd-reader.md', true, join(bundledDir, 'prd-reader.md')],
      ['prioritizer.md', true, join(bundledDir, 'prioritizer.md')],
      ['review-request-scout.md', true, join(bundledDir, 'review-request-scout.md')],
      ['slack-scout.md', true, join(bundledDir, 'slack-scout.md')],
      ['ticket-closer.md', true, join(bundledDir, 'ticket-closer.md')],
      ['ticket-mover.md', true, join(bundledDir, 'ticket-mover.md')],
    ]);
    expect(catalog.core('prioritizer').description).toBe(
      "Ranks the owner's Jira, Slack, GitHub and on-call alert items into one prioritized list.",
    );
  });

  it('runs an edit to a file on the next call, with no restart', () => {
    const catalog = new FsAgentCatalog(dir);
    expect(catalog.core('prioritizer').model).toBe('claude-opus-5-5');

    const path = join(dir, 'prioritizer.md');
    writeFileSync(path, readFileSync(path, 'utf8').replace(/^model: .*$/m, 'model: claude-haiku-5-5'));
    writeFileSync(join(dir, 'reviewer.md'), reviewer);

    expect(catalog.core('prioritizer').model).toBe('claude-haiku-5-5');
    expect(catalog.extras().map((agent) => agent.name)).toEqual(['reviewer']);
  });

  it('names the file when a core agent is invalid, and lists it as invalid', () => {
    writeFileSync(join(dir, 'prioritizer.md'), 'no front matter here');
    const catalog = new FsAgentCatalog(dir);

    expect(() => catalog.core('prioritizer')).toThrow(`agent file ${join(dir, 'prioritizer.md')} is invalid`);
    expect(catalog.list().find((file) => file.fileName === 'prioritizer.md')?.valid).toBe(false);
  });

  it('leaves invalid and core agents out of the extras', () => {
    writeFileSync(join(dir, 'reviewer.md'), reviewer);
    writeFileSync(join(dir, 'broken.md'), 'oops');
    writeFileSync(join(dir, 'notes.txt'), reviewer);

    expect(new FsAgentCatalog(dir).extras().map((agent) => agent.name)).toEqual(['reviewer']);
  });
});
