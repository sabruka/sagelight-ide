import { z } from 'zod';
import type { PrAnnouncer } from '../../domain/ports';
import { runValidated, type ClaudeSourceDeps } from './structured';

export const SLACK_SEARCH_CHANNELS = 'mcp__claude_ai_Slack__slack_search_channels';
export const SLACK_SEND_MESSAGE = 'mcp__claude_ai_Slack__slack_send_message';

const MAX_TURNS = 6;
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;
/** The send tool's inputs a post may set; a thread, a broadcast or a draft is refused. */
const SEND_KEYS = new Set(['channel_id', 'message', 'unfurl_app_links']);

const outputSchema = z.object({
  sent: z.boolean().describe('True once the message was posted'),
  error: z.string().nullable().describe("Why it could not be posted, in Slack's words; null when it was"),
});

/**
 * Posts one message to a Slack channel through the owner's Slack connector, with the `pr-announcer` agent on the
 * source model. The run may only search channels and send: one message, to that channel (when an id), with exactly
 * this text. Anything else is denied before any permission rule (see SdkClaudeRunner).
 */
export class ClaudePrAnnouncer implements PrAnnouncer {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async announce({ channel, text }: { channel: string; text: string }, signal: AbortSignal): Promise<void> {
    let sends = 0;
    const gate = (tool: string, input: Record<string, unknown>): boolean => {
      if (tool === SLACK_SEARCH_CHANNELS) return true;
      if (tool !== SLACK_SEND_MESSAGE || sends > 0) return false;
      const ok =
        Object.keys(input).every((key) => SEND_KEYS.has(key)) &&
        input.message === text &&
        (!CHANNEL_ID.test(channel) || input.channel_id === channel);
      if (ok) sends += 1;
      return ok;
    };
    const where = CHANNEL_ID.test(channel) ? `the channel with id ${channel}` : `#${channel}`;
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: this.deps.catalog.core('pr-announcer').prompt,
        prompt: [
          `Post this message to ${where}, exactly as written between the lines, with nothing added or changed:`,
          '---',
          text,
          '---',
          'Send it once. Then report whether it was posted.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [SLACK_SEARCH_CHANNELS, SLACK_SEND_MESSAGE],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    if (!output.sent) throw new Error(output.error ?? 'Slack did not take the message.');
    if (sends === 0) throw new Error('Claude said it posted, but no message went out.');
  }
}
