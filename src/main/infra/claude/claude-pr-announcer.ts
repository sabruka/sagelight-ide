import { z } from 'zod';
import type { PrAnnouncer } from '../../domain/ports';
import { runValidated, type ClaudeSourceDeps } from './structured';

export const SLACK_SEARCH_CHANNELS = 'mcp__claude_ai_Slack__slack_search_channels';
export const SLACK_SEND_DRAFT = 'mcp__claude_ai_Slack__slack_send_message_draft';

const MAX_TURNS = 6;
const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;
/** The draft tool's inputs a draft may set; a thread reply is refused. */
const DRAFT_KEYS = new Set(['channel_id', 'message']);
/** Slack's error when the owner already has an unsent draft in the channel: it holds one per channel. */
const DRAFT_EXISTS = 'attached_draft_exists';

const outputSchema = z.object({
  drafted: z.boolean().describe('True once Slack saved the draft'),
  error: z.string().nullable().describe("Why it could not be drafted, in Slack's words; null when it was"),
});

/**
 * Drafts one message in a Slack channel through the owner's Slack connector, with the `pr-announcer` agent on the
 * source model. The owner sends it from Slack, so it goes out as theirs, without the connector's "Sent using" footer.
 * The run may only search channels and save one draft: in that channel (when an id), with exactly this text.
 * Anything else, sending included, is denied before any permission rule (see SdkClaudeRunner).
 */
export class ClaudePrAnnouncer implements PrAnnouncer {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async announce({ channel, text }: { channel: string; text: string }, signal: AbortSignal): Promise<void> {
    let drafts = 0;
    const gate = (tool: string, input: Record<string, unknown>): boolean => {
      if (tool === SLACK_SEARCH_CHANNELS) return true;
      if (tool !== SLACK_SEND_DRAFT || drafts > 0) return false;
      const ok =
        Object.keys(input).every((key) => DRAFT_KEYS.has(key)) &&
        input.message === text &&
        (!CHANNEL_ID.test(channel) || input.channel_id === channel);
      if (ok) drafts += 1;
      return ok;
    };
    const byId = CHANNEL_ID.test(channel);
    const where = byId ? `the channel with id ${channel}` : `#${channel}`;
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: this.deps.catalog.core('pr-announcer').prompt,
        prompt: [
          `Draft this message in ${where}, exactly as written between the lines, with nothing added or changed:`,
          '---',
          text,
          '---',
          'Save the draft once; never send it. Then report whether it was drafted.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [SLACK_SEARCH_CHANNELS, SLACK_SEND_DRAFT],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    if (!output.drafted) {
      if (output.error?.includes(DRAFT_EXISTS)) {
        throw new Error(
          `You already have a draft in ${byId ? 'that channel' : `#${channel}`}. Send or delete it in Slack, then try again.`,
        );
      }
      throw new Error(output.error ?? 'Slack did not save the draft.');
    }
    if (drafts === 0) throw new Error('Claude said it drafted the post, but no draft was made.');
  }
}
