import { describe, expect, it } from 'vitest';
import { ClaudePrdReader, DRIVE_METADATA, DRIVE_READ } from './claude-prd-reader';
import { deps, fakeCatalog, fakeRunner } from './testing';

const DOC = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit';
const signal = new AbortController().signal;
const catalog = fakeCatalog({ 'prd-reader': [DRIVE_READ, DRIVE_METADATA] });

const answer = (over: Record<string, unknown> = {}) => ({
  title: ' Checkout redesign ',
  status: 'In review',
  epicKey: 'gg-1305',
  jiraProject: null,
  rfcLinks: ['https://acme.atlassian.net/wiki/spaces/ENG/pages/1/RFC', 'https://example.com/not-an-rfc'],
  designLinks: ['https://www.figma.com/file/abc', 'not a link', DOC],
  ...over,
});

describe('ClaudePrdReader', () => {
  it('asks the prd-reader to read only that Google Doc', async () => {
    const runner = fakeRunner(answer());
    await new ClaudePrdReader(deps(runner, catalog)).readPrd(DOC, signal);

    const query = runner.queries[0]!;
    expect(query).toMatchObject({
      systemPrompt: 'prd-reader system prompt',
      allowedTools: [DRIVE_READ, DRIVE_METADATA],
      model: 'fetch-model',
    });
    expect(query.prompt).toContain('fileId "1AbCdEfGhIjKlMnOp"');
    expect(query.prompt).toContain('"Document status" row, else the "Status" row');
    expect(query.canUseTool?.(DRIVE_READ, { fileId: '1AbCdEfGhIjKlMnOp' })).toBe(true);
    expect(query.canUseTool?.(DRIVE_READ, { fileId: 'someone-elses-file' })).toBe(false);
    expect(query.canUseTool?.('mcp__claude_ai_Google_Drive__update_file', { fileId: '1AbCdEfGhIjKlMnOp' })).toBe(false);
  });

  it('cleans the answer: the key upper-cased, its project kept, only real RFC and design links', async () => {
    const facts = await new ClaudePrdReader(deps(fakeRunner(answer()), catalog)).readPrd(DOC, signal);
    expect(facts).toEqual({
      title: 'Checkout redesign',
      status: 'In review',
      epicKey: 'GG-1305',
      jiraProject: 'GG',
      rfcLinks: ['https://acme.atlassian.net/wiki/spaces/ENG/pages/1/RFC'],
      designLinks: ['https://www.figma.com/file/abc'],
    });
  });

  it('drops an epic key that is not one, and an empty status', async () => {
    const facts = await new ClaudePrdReader(
      deps(fakeRunner(answer({ epicKey: 'TBD', status: '  ', jiraProject: 'gg' })), catalog),
    ).readPrd(DOC, signal);
    expect(facts).toMatchObject({ epicKey: null, status: null, jiraProject: 'GG' });
  });

  it('drops links too long to keep', async () => {
    const long = `https://www.figma.com/file/${'a'.repeat(2000)}`;
    const rfcLong = `https://acme.atlassian.net/wiki/spaces/ENG/pages/1/${'b'.repeat(2000)}`;
    const facts = await new ClaudePrdReader(
      deps(fakeRunner(answer({ rfcLinks: [rfcLong], designLinks: [long, ''] })), catalog),
    ).readPrd(DOC, signal);
    expect(facts).toMatchObject({ rfcLinks: [], designLinks: [] });
  });

  it('refuses a link that is not a Google Doc without starting Claude', async () => {
    const runner = fakeRunner();
    await expect(new ClaudePrdReader(deps(runner, catalog)).readPrd('https://example.com/doc', signal)).rejects.toThrow(
      /not a Google Doc/,
    );
    expect(runner.queries).toEqual([]);
  });
});
