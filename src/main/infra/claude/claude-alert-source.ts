import { z } from 'zod';
import { itemId, type IntakeItem, type IsoDate } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import { ALERT_TYPES, type AlertMetadata, type AlertProvider, type AlertType } from '../../domain/metadata';
import { SourceNeedsSetupError, type ItemSource } from '../../domain/ports';
import { localDate, runValidated, scout, type ClaudeSourceDeps } from './structured';

/** Each alert type's provider, the shape of its id, and its page under the site URL. */
const ALERT_TYPE: Readonly<Record<AlertType, { provider: AlertProvider; id: RegExp; path: string }>> = {
  'datadog-monitor': { provider: 'datadog', id: /^\d+$/, path: 'monitors' },
  'datadog-incident': { provider: 'datadog', id: /^\d+$/, path: 'incidents' },
  'sentry-issue': { provider: 'sentry', id: /^[A-Z0-9][A-Z0-9_-]*-[A-Z0-9]+$/, path: 'issues' },
};

/** A noisy team can have dozens of monitors firing; the most severe ones are enough to act on. */
const ALERT_LIMIT = 25;

/** Built per run, so `team` can only be one of the owner's teams. */
function outputSchema(teams: readonly [string, ...string[]]) {
  const alert = z
    .object({
      type: z.enum(ALERT_TYPES),
      id: z
        .string()
        .describe(
          'The monitor or incident id (digits), or the Sentry short id (e.g. WEB-API-1A2), exactly as returned',
        ),
      siteUrl: z
        .string()
        .regex(/^https:\/\/[a-z0-9.-]+\/?$/i)
        .describe(
          'The Datadog site, e.g. https://app.datadoghq.com, or the Sentry organization, e.g. https://acme.sentry.io',
        ),
      title: z.string().min(1),
      summary: z.string().describe('One or two sentences on what is wrong and where, or an empty string'),
      team: z.enum(teams),
      status: z.string().min(1).describe('Monitor state (Alert, Warn), incident state (active) or Sentry status'),
      severity: z
        .string()
        .min(1)
        .nullable()
        .describe(
          'Monitor priority as P1–P5, incident severity as SEV-1–SEV-5, or Sentry level; null when it has none',
        ),
      since: z
        .string()
        .refine((value) => !Number.isNaN(Date.parse(value)), 'must be an ISO 8601 date-time')
        .describe(
          "When it started, ISO 8601 with a timezone: the Sentry issue's firstSeen, the incident's created time, or the monitor's last state change (its created time when the tool shows no other)",
        ),
    })
    .refine((alert) => ALERT_TYPE[alert.type].id.test(alert.id), {
      message: 'id does not have the shape of this alert type',
      path: ['id'],
    });
  return z.object({ alerts: z.array(alert) });
}

type Alert = z.infer<ReturnType<typeof outputSchema>>['alerts'][number];

const prompt = (today: string, teams: readonly string[]) => `Today is ${today}. The owner's teams: ${teams.join(', ')}.

Find what needs these teams right now, in three groups:

1. Datadog monitors in Alert or Warn tagged with one of the teams. Search monitors with \`team:<team> status:(alert OR warn) muted:false -draft_status:draft\`: the results do not show whether a monitor is a draft, and a draft notifies no one, so keep \`-draft_status:draft\` in every monitor search. Set "type" to "datadog-monitor".
2. Active Datadog incidents for the teams. Search incidents with, for example, \`state:active AND team:<team>\`. Set "type" to "datadog-incident".
3. Unresolved Sentry issues assigned to the teams and seen in the last 24 hours. Find the organization, then search issues with \`is:unresolved assigned:#<team>\` over the 24h period. Set "type" to "sentry-issue".

List at most ${ALERT_LIMIT}, the most severe first. Give each id exactly as the tool returns it. Answer with the structured output only.`;

/** One alert read again on its own. */
const oneSchema = z.object({
  active: z
    .boolean()
    .describe(
      'True while it still needs the team: a monitor in Alert or Warn and not muted, an incident still active or stable, a Sentry issue unresolved and not ignored',
    ),
  title: z.string().min(1),
  summary: z.string().describe('One or two sentences on what is wrong and where, or an empty string'),
  status: z.string().min(1).describe('Monitor state (Alert, Warn, OK), incident state or Sentry status'),
  severity: z
    .string()
    .min(1)
    .nullable()
    .describe('Monitor priority as P1–P5, incident severity as SEV-1–SEV-5, or Sentry level; null when none'),
  since: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'must be an ISO 8601 date-time')
    .describe(
      "When it started, ISO 8601 with a timezone: the Sentry issue's firstSeen, the incident's created time, or the monitor's last state change",
    ),
});

const NAMES: Readonly<Record<AlertType, string>> = {
  'datadog-monitor': 'Datadog monitor',
  'datadog-incident': 'Datadog incident',
  'sentry-issue': 'Sentry issue',
};

const onePrompt = (type: AlertType, id: string, url: string) =>
  `Read the ${NAMES[type]} ${id} (${url}) and nothing else: whether it still needs the team, its title, state, severity and when it started. Answer with the structured output only.`;

function toItem(alert: Alert): IntakeItem {
  const type = ALERT_TYPE[alert.type];
  const metadata: AlertMetadata = {
    provider: type.provider,
    alertType: alert.type,
    alertId: alert.id,
    severity: alert.severity,
    team: alert.team,
    status: alert.status,
  };
  const externalId = `${alert.type}:${alert.id}`;
  const updatedAt = new Date(alert.since).toISOString() as IsoDate;
  return {
    id: itemId('alert', externalId),
    kind: 'alert',
    sourceId: 'alerts',
    externalId,
    title: alert.title,
    summary: alert.summary,
    url: `${alert.siteUrl.replace(/\/$/, '')}/${type.path}/${alert.id}`,
    workspaceKey: null,
    metadata,
    updatedAt,
    fingerprint: fingerprint({ updatedAt, metadata }),
  };
}

/** Datadog monitors and incidents and Sentry issues for the owner's teams, through their Datadog and Sentry MCP servers. */
export class ClaudeAlertSource implements ItemSource {
  readonly id = 'alerts';

  constructor(private readonly deps: ClaudeSourceDeps) {}

  async fetch(signal: AbortSignal): Promise<IntakeItem[]> {
    const { models, onCall } = this.deps.settings.get();
    const [team, ...more] = onCall.teams;
    if (team === undefined) throw new SourceNeedsSetupError('Set your team in Settings → On-Call');
    const teams = [team, ...more] as const;
    const agent = scout(this.deps.catalog, 'alert-scout');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(this.deps.clock.now()), teams),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: 30,
        signal,
      },
      outputSchema(teams),
    );
    const items = output.alerts.map(toItem);
    return [...new Map(items.map((item) => [item.id, item])).values()].slice(0, ALERT_LIMIT);
  }

  /** Reads one monitor, incident or Sentry issue again. Null once it has recovered, resolved or been muted. */
  async fetchOne(item: IntakeItem, signal: AbortSignal): Promise<IntakeItem | null> {
    const metadata = item.metadata as Partial<AlertMetadata>;
    const type = metadata.alertType;
    if (item.kind !== 'alert' || !type || !ALERT_TYPE[type] || !metadata.alertId || !metadata.team) {
      throw new Error(`Not an alert: ${item.externalId}`);
    }
    const agent = scout(this.deps.catalog, 'alert-scout');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: onePrompt(type, metadata.alertId, item.url),
        model: this.deps.settings.get().models.fetch,
        allowedTools: agent.tools,
        maxTurns: 10,
        signal,
      },
      oneSchema,
    );
    if (!output.active) return null;
    const { active: _active, ...fields } = output;
    const siteUrl = item.url.slice(0, item.url.length - `/${ALERT_TYPE[type].path}/${metadata.alertId}`.length);
    return toItem({ ...fields, type, id: metadata.alertId, siteUrl, team: metadata.team });
  }
}
