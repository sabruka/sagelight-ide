import {
  query as sdkQuery,
  type HookCallbackMatcher,
  type Options,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { tmpdir } from 'node:os';
import type { ClaudeRunner, SettingsStore, StructuredQuery } from '../../domain/ports';

export type QueryFn = (params: { prompt: string; options: Options }) => AsyncIterable<SDKMessage>;

export interface RunUsage {
  model: string;
  durationMs: number;
  costUsd: number;
  turns: number;
  /** Tools the model tried that the allow-list refused; a scout with only denials has lost its connector. */
  deniedTools: string[];
}

export interface SdkRunnerDeps {
  settings: Pick<SettingsStore, 'getApiKey'>;
  /** Packaged builds must name the bundled binary: the SDK's own lookup points inside app.asar. */
  executablePath?: () => string;
  query?: QueryFn;
  onUsage?: (usage: RunUsage) => void;
}

export class ClaudeRunError extends Error {
  override readonly name = 'ClaudeRunError';
}

/** Stands in for Claude when SAGELIGHT_CLAUDE=off: every query fails at once, so nothing launches or bills. */
export const claudeOff: ClaudeRunner = {
  runStructured: () => Promise.reject(new ClaudeRunError('Claude is off for this run (SAGELIGHT_CLAUDE=off)')),
};

const DENY = {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse' as const,
    permissionDecision: 'deny' as const,
    permissionDecisionReason: 'Not allowed by Sagelight.',
  },
};

/** Claude Code hands back the structured answer as a call to this tool; denying it would fail every run. */
const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

const allowAll: NonNullable<StructuredQuery['canUseTool']> = () => true;

/**
 * A PreToolUse hook on every run that denies any call outside the allow-list or refused by the gate. A hook decides
 * before the permission rules, so the owner's own allow rules cannot let a refused call through (Jira and Slack text
 * the scouts read is untrusted); if the hook fails, the call is blocked. The structured answer always passes.
 */
function gateHook(allowed: readonly string[], gate: NonNullable<StructuredQuery['canUseTool']>): HookCallbackMatcher {
  return {
    onFailure: 'block',
    hooks: [
      async (input) => {
        if (input.hook_event_name !== 'PreToolUse' || input.tool_name === STRUCTURED_OUTPUT_TOOL) return {};
        const args = typeof input.tool_input === 'object' && input.tool_input !== null ? input.tool_input : {};
        const ok = allowed.includes(input.tool_name) && gate(input.tool_name, args as Record<string, unknown>);
        return ok ? {} : DENY;
      },
    ],
  };
}

/**
 * One headless Claude Code run with the owner's user settings (so their claude.ai connectors load), no prompts
 * (anything not allow-listed is denied), no built-in tools, and no saved session.
 */
export class SdkClaudeRunner implements ClaudeRunner {
  constructor(private readonly deps: SdkRunnerDeps) {}

  async runStructured(q: StructuredQuery): Promise<unknown> {
    q.signal.throwIfAborted();
    const abortController = new AbortController();
    const abort = () => abortController.abort(q.signal.reason);
    q.signal.addEventListener('abort', abort, { once: true });

    const apiKey = this.deps.settings.getApiKey();
    const noTools = q.allowedTools.length === 0;
    const options: Options = {
      systemPrompt: q.systemPrompt,
      model: q.model,
      tools: [],
      allowedTools: [...q.allowedTools],
      // With no tools at all, skip loading MCP servers too.
      ...(noTools ? { strictMcpConfig: true } : {}),
      hooks: { PreToolUse: [gateHook(q.allowedTools, q.canUseTool ?? allowAll)] },
      permissionMode: 'dontAsk',
      settingSources: ['user'],
      outputFormat: { type: 'json_schema', schema: q.schema },
      maxTurns: q.maxTurns,
      abortController,
      persistSession: false,
      cwd: tmpdir(),
      env: apiKey ? { ...process.env, ANTHROPIC_API_KEY: apiKey } : { ...process.env },
      ...(this.deps.executablePath ? { pathToClaudeCodeExecutable: this.deps.executablePath() } : {}),
    };

    const started = Date.now();
    try {
      for await (const message of (this.deps.query ?? sdkQuery)({ prompt: q.prompt, options })) {
        if (message.type !== 'result') continue;
        this.deps.onUsage?.({
          model: q.model,
          durationMs: Date.now() - started,
          costUsd: message.total_cost_usd,
          turns: message.num_turns,
          deniedTools: message.permission_denials.map((denial) => denial.tool_name),
        });
        if (message.subtype !== 'success') {
          throw new ClaudeRunError(
            `Claude run failed (${message.subtype}): ${message.errors.join('; ') || 'no detail'}`,
          );
        }
        if (message.structured_output === undefined) throw new ClaudeRunError('Claude returned no structured output');
        return message.structured_output;
      }
      throw new ClaudeRunError('Claude ended without a result');
    } finally {
      q.signal.removeEventListener('abort', abort);
    }
  }
}
