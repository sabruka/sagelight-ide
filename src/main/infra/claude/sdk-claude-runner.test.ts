import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import type { StructuredQuery } from '../../domain/ports';
import { ClaudeRunError, SdkClaudeRunner, type QueryFn, type RunUsage } from './sdk-claude-runner';

const success = {
  type: 'result',
  subtype: 'success',
  total_cost_usd: 0.12,
  num_turns: 3,
  permission_denials: [],
  structured_output: { ok: 1 },
};

/** A stand-in for the SDK's query(): records the options and yields the scripted messages. */
function fakeQuery(...messages: unknown[]): QueryFn & { calls: Options[] } {
  const calls: Options[] = [];
  const fn = async function* ({ options }: { prompt: string; options: Options }) {
    calls.push(options);
    for (const message of messages) {
      if (message === 'wait-for-abort') {
        await new Promise((resolve) => options.abortController?.signal.addEventListener('abort', resolve));
        throw new Error('aborted');
      }
      yield message as SDKMessage;
    }
  };
  return Object.assign(fn, { calls });
}

const query = (overrides: Partial<StructuredQuery> = {}): StructuredQuery => ({
  systemPrompt: 'system',
  prompt: 'prompt',
  model: 'claude-test-model',
  allowedTools: ['mcp__fake__search'],
  schema: { type: 'object' },
  maxTurns: 5,
  signal: new AbortController().signal,
  ...overrides,
});

const noKey = { getApiKey: () => null };

/** Asks the run's PreToolUse hook about one call; undefined means allowed. */
async function decide(options: Options, tool_name: string, tool_input: unknown) {
  const [matcher] = options.hooks?.PreToolUse ?? [];
  const output = await matcher!.hooks[0]!(
    { hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't1' } as never,
    't1',
    { signal: new AbortController().signal },
  );
  return 'hookSpecificOutput' in output ? output.hookSpecificOutput : undefined;
}

describe('SdkClaudeRunner', () => {
  it('returns the structured output with the owner’s settings, no prompts and only the allowed tools', async () => {
    const sdk = fakeQuery({ type: 'system' }, success);
    const runner = new SdkClaudeRunner({ settings: noKey, query: sdk, executablePath: () => '/bundled/claude' });

    expect(await runner.runStructured(query())).toEqual({ ok: 1 });
    expect(sdk.calls[0]).toMatchObject({
      systemPrompt: 'system',
      model: 'claude-test-model',
      tools: [],
      allowedTools: ['mcp__fake__search'],
      permissionMode: 'dontAsk',
      settingSources: ['user'],
      outputFormat: { type: 'json_schema', schema: { type: 'object' } },
      maxTurns: 5,
      persistSession: false,
      pathToClaudeCodeExecutable: '/bundled/claude',
    });
    expect(sdk.calls[0]?.strictMcpConfig).toBeUndefined();
  });

  it('without a gate, still denies any tool outside the allow-list, whatever the owner’s own rules allow', async () => {
    const sdk = fakeQuery(success);
    await new SdkClaudeRunner({ settings: noKey, query: sdk }).runStructured(query());

    const options = sdk.calls[0]!;
    expect(options.hooks?.PreToolUse?.[0]?.onFailure).toBe('block');
    expect(await decide(options, 'mcp__fake__search', {})).toBeUndefined();
    expect(await decide(options, 'mcp__claude_ai_Slack__slack_send_message', { message: 'hi' })).toMatchObject({
      permissionDecision: 'deny',
    });
  });

  it('always lets the structured answer through: Claude Code returns it as a StructuredOutput tool call', async () => {
    const sdk = fakeQuery(success, success);
    const runner = new SdkClaudeRunner({ settings: noKey, query: sdk });
    await runner.runStructured(query());
    await runner.runStructured(query({ allowedTools: ['mcp__x__send'], canUseTool: () => false }));

    for (const options of sdk.calls) expect(await decide(options, 'StructuredOutput', { ok: 1 })).toBeUndefined();
  });

  it('with a gate, denies before any permission rule an unlisted tool or a call the gate refuses', async () => {
    const sdk = fakeQuery(success);
    const gate = (_tool: string, input: Record<string, unknown>) => input.text === 'ok';
    await new SdkClaudeRunner({ settings: noKey, query: sdk }).runStructured(
      query({ allowedTools: ['mcp__x__send'], canUseTool: gate }),
    );

    const options = sdk.calls[0]!;
    expect(options).toMatchObject({ permissionMode: 'dontAsk', allowedTools: ['mcp__x__send'] });
    const [matcher] = options.hooks?.PreToolUse ?? [];
    expect(matcher?.onFailure).toBe('block');
    const decide = async (tool_name: string, tool_input: unknown) => {
      const output = await matcher!.hooks[0]!(
        { hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 't1' } as never,
        't1',
        { signal: new AbortController().signal },
      );
      return 'hookSpecificOutput' in output ? output.hookSpecificOutput : undefined;
    };
    expect(await decide('mcp__x__send', { text: 'ok' })).toBeUndefined();
    expect(await decide('mcp__x__send', { text: 'something else' })).toEqual({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'Not allowed by Sagelight.',
    });
    expect(await decide('mcp__x__other', { text: 'ok' })).toMatchObject({ permissionDecision: 'deny' });
  });

  it('loads no MCP servers when the query allows no tools', async () => {
    const sdk = fakeQuery(success);

    await new SdkClaudeRunner({ settings: noKey, query: sdk }).runStructured(query({ allowedTools: [] }));

    expect(sdk.calls[0]).toMatchObject({ tools: [], allowedTools: [], strictMcpConfig: true });
  });

  it('sets ANTHROPIC_API_KEY only when the owner stored one', async () => {
    const sdk = fakeQuery(success, success);

    await new SdkClaudeRunner({ settings: { getApiKey: () => 'sk-invented' }, query: sdk }).runStructured(query());
    await new SdkClaudeRunner({ settings: noKey, query: sdk }).runStructured(query());

    expect(sdk.calls[0]?.env?.ANTHROPIC_API_KEY).toBe('sk-invented');
    expect(sdk.calls[1]?.env?.ANTHROPIC_API_KEY).toBe(process.env.ANTHROPIC_API_KEY);
  });

  it('reports usage and throws on a failed run', async () => {
    const usage: RunUsage[] = [];
    const failed = {
      ...success,
      subtype: 'error_max_turns',
      errors: ['too many turns'],
      permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {} }],
    };
    const runner = new SdkClaudeRunner({ settings: noKey, query: fakeQuery(failed), onUsage: (u) => usage.push(u) });

    await expect(runner.runStructured(query())).rejects.toThrow(ClaudeRunError);
    expect(usage).toEqual([
      { model: 'claude-test-model', durationMs: expect.any(Number), costUsd: 0.12, turns: 3, deniedTools: ['Bash'] },
    ]);
  });

  it('aborts the Claude process when the caller aborts', async () => {
    const sdk = fakeQuery('wait-for-abort');
    const controller = new AbortController();
    const run = new SdkClaudeRunner({ settings: noKey, query: sdk }).runStructured(
      query({ signal: controller.signal }),
    );

    controller.abort(new Error('refresh cancelled'));

    await expect(run).rejects.toThrow();
    expect(sdk.calls[0]?.abortController?.signal.aborted).toBe(true);
  });
});
