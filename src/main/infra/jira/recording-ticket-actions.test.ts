import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RecordingTicketActions } from './recording-ticket-actions';

describe('RecordingTicketActions', () => {
  it('appends each close to the file, one JSON line each, and touches no Jira', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sagelight-jira-')), 'jira-writes.jsonl');
    const actions = new RecordingTicketActions(path);
    const ticket = { key: 'PLAT-1', site: 'acme.atlassian.net', title: 'One' };

    await actions.closeWontDo(ticket, 'First', new AbortController().signal);
    await actions.closeWontDo({ ...ticket, key: 'PLAT-2' }, 'Second', new AbortController().signal);

    expect(
      readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    ).toEqual([
      { type: 'closeWontDo', key: 'PLAT-1', site: 'acme.atlassian.net', comment: 'First' },
      { type: 'closeWontDo', key: 'PLAT-2', site: 'acme.atlassian.net', comment: 'Second' },
    ]);
  });
});
