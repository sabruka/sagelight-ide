import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { ClaudePrAnnouncer, SLACK_SEARCH_CHANNELS, SLACK_SEND_MESSAGE } from './claude-pr-announcer';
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

const send = (input: Record<string, unknown>): [string, Record<string, unknown>] => [SLACK_SEND_MESSAGE, input];

describe('ClaudePrAnnouncer', () => {
  it('asks the pr-announcer agent, with only channel search and send, to post the exact text', async () => {
    const { runner, queries } = scriptedRun({ sent: true, error: null }, [
      send({ channel_id: 'C0PRREQ01', message: text }),
    ]);

    await new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal);

    expect(queries[0]).toMatchObject({
      systemPrompt: 'pr-announcer system prompt',
      model: 'fetch-model',
      allowedTools: [SLACK_SEARCH_CHANNELS, SLACK_SEND_MESSAGE],
      maxTurns: 6,
    });
    expect(queries[0]?.prompt).toContain('#pr-requests');
    expect(queries[0]?.prompt).toContain(text);
  });

  it('lets through one send of exactly that text, with nothing else set, and refuses the rest', async () => {
    const { runner, verdicts } = scriptedRun({ sent: true, error: null }, [
      [SLACK_SEARCH_CHANNELS, { query: 'pr-requests' }],
      send({ channel_id: 'C0PRREQ01', message: `${text} ` }),
      send({ channel_id: 'C0PRREQ01', message: text, thread_ts: '1765000000.000100' }),
      ['mcp__claude_ai_Slack__slack_read_channel', {}],
      send({ channel_id: 'C0PRREQ01', message: text, unfurl_app_links: true }),
      send({ channel_id: 'C0PRREQ01', message: text }),
    ]);

    await new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal);

    expect(verdicts).toEqual([true, false, false, false, true, false]);
  });

  it('sends only to the channel id the owner named, when they named an id', async () => {
    const { runner, verdicts } = scriptedRun({ sent: true, error: null }, [
      send({ channel_id: 'C0OTHER99', message: text }),
      send({ channel_id: 'C0PRREQ01', message: text }),
    ]);

    await new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'C0PRREQ01', text }, signal);

    expect(verdicts).toEqual([false, true]);
  });

  it('rejects with the agent’s error when it could not post', async () => {
    const { runner } = scriptedRun({ sent: false, error: 'not in channel' });
    await expect(
      new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal),
    ).rejects.toThrow('not in channel');
  });

  it('rejects when the agent says it posted but no send got through', async () => {
    const { runner } = scriptedRun({ sent: true, error: null });
    await expect(
      new ClaudePrAnnouncer(deps(runner)).announce({ channel: 'pr-requests', text }, signal),
    ).rejects.toThrow('Claude said it posted, but no message went out.');
  });
});
