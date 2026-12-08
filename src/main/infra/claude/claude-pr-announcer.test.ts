import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { ClaudePrAnnouncer, SLACK_SEARCH_CHANNELS, SLACK_SEND_DRAFT } from './claude-pr-announcer';
import { deps } from './testing';

const text = '[Debounce the search box](https://github.com/acme/web/pull/88)';
const signal = new AbortController().signal;

/** A run that tries the given tool calls through the query's gate, then answers. Records the query and the verdicts. */
function scriptedRun(answer: unknown, calls: [string, Record<string, unknown>][] = []) {
  const queries: StructuredQuery[] = [];
  const verdicts: boolean[] = [];
  const runner: ClaudeRunner = {
    runStructured: async (query) => {
      queries.push(query);
      for (const [tool, input] of calls) verdicts.push(query.canUseTool?.(tool, input) ?? true);
      return answer;
    },
  };
  return { runner, queries, verdicts };
}

const draft = (input: Record<string, unknown>): [string, Record<string, unknown>] => [SLACK_SEND_DRAFT, input];

describe('ClaudePrAnnouncer', () => {
  it('asks the pr-announcer agent, with only channel search and drafts, to draft the exact text', async () => {
    const { runner, queries } = scriptedRun({ drafted: true, error: null }, [
      draft({ channel_id: 'C0PRREQ01', message: text }),
    ]);

    await new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal);

    expect(queries[0]).toMatchObject({
      systemPrompt: 'pr-announcer system prompt',
      model: 'fetch-model',
      allowedTools: [SLACK_SEARCH_CHANNELS, SLACK_SEND_DRAFT],
      maxTurns: 6,
    });
    expect(queries[0]?.prompt).toContain('#pr-requests');
    expect(queries[0]?.prompt).toContain(text);
  });

  it('lets through one draft of exactly that text, with nothing else set, and refuses the rest', async () => {
    const { runner, verdicts } = scriptedRun({ drafted: true, error: null }, [
      [SLACK_SEARCH_CHANNELS, { query: 'pr-requests' }],
      draft({ channel_id: 'C0PRREQ01', message: `${text} ` }),
      draft({ channel_id: 'C0PRREQ01', message: text, thread_ts: '1765000000.000100' }),
      ['mcp__claude_ai_Slack__slack_send_message', { channel_id: 'C0PRREQ01', message: text }],
      ['mcp__claude_ai_Slack__slack_read_channel', {}],
      draft({ channel_id: 'C0PRREQ01', message: text }),
      draft({ channel_id: 'C0PRREQ01', message: text }),
    ]);

    await new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal);

    expect(verdicts).toEqual([true, false, false, false, false, true, false]);
  });

  it('drafts only in the channel id the owner named, when they named an id', async () => {
    const { runner, verdicts } = scriptedRun({ drafted: true, error: null }, [
      draft({ channel_id: 'C0OTHER99', message: text }),
      draft({ channel_id: 'C0PRREQ01', message: text }),
    ]);

    await new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'C0PRREQ01', text }, signal);

    expect(verdicts).toEqual([false, true]);
  });

  it('rejects with the agent’s error when it could not draft', async () => {
    const { runner } = scriptedRun({ drafted: false, error: 'not in channel' });
    await expect(
      new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal),
    ).rejects.toThrow('not in channel');
  });

  it('says to send or delete the waiting draft when the channel already has one', async () => {
    const { runner } = scriptedRun({ drafted: false, error: 'attached_draft_exists' });
    await expect(
      new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal),
    ).rejects.toThrow('You already have a draft in #pr-requests. Send or delete it in Slack, then try again.');
  });

  it('rejects when the agent says it drafted but no draft got through', async () => {
    const { runner } = scriptedRun({ drafted: true, error: null });
    await expect(
      new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal),
    ).rejects.toThrow('Claude said it drafted the post, but no draft was made.');
  });
});
