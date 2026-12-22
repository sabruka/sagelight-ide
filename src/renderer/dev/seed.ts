// Invented seed data for the dev fake. Every name, repo and ticket here is made up.

import { DEFAULT_FACTORY_LAYOUT } from '@shared/factory';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import {
  itemId,
  type AppSettings,
  type BumpDirection,
  type FeedbackId,
  type Horizon,
  type IntakeItem,
  type IntakeSnapshot,
  type IsoDate,
  type ItemKind,
  type ItemVisibility,
  type Prerequisite,
  type PriorityFeedback,
  type SourceId,
} from '@shared/domain';

export interface SeedEntry {
  item: IntakeItem;
  horizon: Horizon;
  score: number;
  rationale: string;
  visibility: ItemVisibility;
  changedSincePark: boolean;
}

export interface Seed {
  entries: SeedEntry[];
  feedback: PriorityFeedback[];
  sources: IntakeSnapshot['sources'];
  lastRefreshedAt: IsoDate | null;
  rankedBy: IntakeSnapshot['rankedBy'];
  rankingNotice: string | null;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const iso = (date: Date): IsoDate => date.toISOString() as IsoDate;
const ago = (now: Date, ms: number): IsoDate => iso(new Date(now.getTime() - ms));

/** A local calendar day `days` from now, as `YYYY-MM-DD`. */
function day(now: Date, days: number): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const SOURCE_OF: Record<ItemKind, SourceId> = {
  jira: 'jira',
  slack: 'slack',
  'github-pr': 'github',
  'github-issue': 'github',
  alert: 'alerts',
};

const URL_OF: Record<ItemKind, (externalId: string) => string> = {
  jira: (key) => `https://northwind.atlassian.example/browse/${key}`,
  slack: (id) => `https://northwind.slack.example/archives/${id}`,
  'github-pr': (ref) => `https://github.example/${ref.replace('#', '/pull/')}`,
  'github-issue': (ref) => `https://github.example/${ref.replace('#', '/issues/')}`,
  alert: (ref) => {
    const [type, id] = ref.split(':');
    if (type === 'sentry-issue') return `https://northwind.sentry.example/issues/${id}`;
    return `https://datadog.example/${type === 'datadog-incident' ? 'incidents' : 'monitors'}/${id}`;
  },
};

interface ItemSpec {
  kind: ItemKind;
  externalId: string;
  title: string;
  summary: string;
  workspaceKey?: string;
  metadata: IntakeItem['metadata'];
  updatedAgo: number;
  horizon: Horizon;
  score: number;
  rationale: string;
  visibility?: ItemVisibility;
  changedSincePark?: boolean;
}

function entry(now: Date, spec: ItemSpec): SeedEntry {
  return {
    item: {
      id: itemId(spec.kind, spec.externalId),
      kind: spec.kind,
      sourceId: SOURCE_OF[spec.kind],
      externalId: spec.externalId,
      title: spec.title,
      summary: spec.summary,
      url: URL_OF[spec.kind](spec.externalId),
      workspaceKey: spec.workspaceKey ?? null,
      metadata: spec.metadata,
      updatedAt: ago(now, spec.updatedAgo),
      fingerprint: `${spec.externalId}@1`,
    },
    horizon: spec.horizon,
    score: spec.score,
    rationale: spec.rationale,
    visibility: spec.visibility ?? { state: 'active' },
    changedSincePark: spec.changedSincePark ?? false,
  };
}

function seedEntries(now: Date): SeedEntry[] {
  const tomorrowMorning = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9);
  return [
    entry(now, {
      kind: 'alert',
      externalId: 'datadog-monitor:4242',
      title: 'Checkout p90 latency is above 2 s',
      summary:
        'The storefront checkout endpoint has been slow for 25 minutes. It started a few minutes after the 09:10 deploy of the pricing service.',
      metadata: {
        provider: 'datadog',
        alertType: 'datadog-monitor',
        alertId: '4242',
        status: 'Alert',
        severity: 'P2',
        team: 'storefront',
      },
      updatedAgo: 25 * MINUTE,
      horizon: 'short',
      score: 96,
      rationale: 'Monitor alerting (P2) for storefront: checkout is slow for every shopper right now.',
    }),
    entry(now, {
      kind: 'jira',
      externalId: 'PLAT-482',
      title: 'Login times out after the SSO redirect on Safari',
      summary:
        'Users on Safari 19 land back on the login page after the identity provider redirect. The session cookie is set with SameSite=None but the redirect strips it. Repro steps and a HAR file are attached to the ticket.',
      workspaceKey: 'PLAT',
      metadata: { status: 'In Progress', priority: 'Highest', due: day(now, 1), sprint: 'Sprint 48' },
      updatedAgo: 40 * MINUTE,
      horizon: 'short',
      score: 94,
      rationale: 'Due tomorrow and blocks the 4.2 release; you bumped it up for that reason.',
    }),
    entry(now, {
      kind: 'github-pr',
      externalId: 'northwind/api#1287',
      title: 'Add a retry budget to the webhook dispatcher',
      summary:
        'Caps retries per endpoint at 20% of traffic over a rolling minute, so one failing customer endpoint cannot starve the queue. Adds metrics and a feature flag.',
      workspaceKey: 'northwind/api',
      metadata: {
        status: 'Review requested',
        ci: 'passing',
        author: 'mira-k',
        role: 'review-requested',
        draft: false,
        createdAt: ago(now, 3 * DAY),
        repo: 'northwind/api',
        approvedBy: 'jo-lee,priya-s,dana-o',
        approvals: 3,
        mergeState: 'clean',
        mergeMethods: 'squash,merge,rebase',
        baseRef: 'main',
      },
      updatedAgo: 2 * DAY,
      horizon: 'short',
      score: 88,
      rationale: 'Your review was requested two days ago and the author is blocked on it.',
    }),
    entry(now, {
      kind: 'slack',
      externalId: 'C04PLATFORM-1733',
      title: 'Dana Ortiz: "Can you sanity-check the migration plan before Thursday?"',
      summary:
        'Dana shared the Postgres 17 migration runbook in #eng-platform and asked you to check the rollback section before the Thursday change review.',
      metadata: {
        channel: '#eng-platform',
        from: 'Dana Ortiz',
        replies: 3,
        certainty: 95,
        certaintyReason: 'Dana asks you by name in a thread you started, and nobody has answered.',
      },
      updatedAgo: 26 * 60 * MINUTE,
      horizon: 'short',
      score: 81,
      rationale: 'A direct ask with a Thursday deadline, unanswered for a day.',
    }),
    entry(now, {
      kind: 'github-pr',
      externalId: 'northwind/web#904',
      title: 'Migrate the settings page to the new form kit',
      summary:
        'Your PR. Two end-to-end tests fail on the billing tab and a reviewer asked for the validation messages to match the design spec.',
      workspaceKey: 'northwind/web',
      metadata: {
        status: 'Changes requested',
        ci: 'failing',
        author: 'you',
        role: 'author',
        draft: false,
        createdAt: ago(now, 9 * DAY),
        repo: 'northwind/web',
        approvedBy: 'mira-k',
        approvals: 1,
        mergeState: 'blocked',
        mergeMethods: 'squash',
        baseRef: 'main',
      },
      updatedAgo: 5 * 60 * MINUTE,
      horizon: 'short',
      score: 76,
      rationale: 'Your PR: CI is red and a reviewer requested changes.',
    }),
    entry(now, {
      kind: 'slack',
      externalId: 'C06ENGREVIEW-2204',
      title: 'Sam Rivera: "Ready for review again: the checkout retry PR"',
      summary: 'Sam answered your comments on northwind/web#911 and asked for another look in a #eng-reviews thread.',
      metadata: {
        channel: '#eng-reviews',
        from: 'Sam Rivera',
        replies: 4,
        reviewRequest: true,
        certainty: 70,
        certaintyReason: 'A review request in a review channel; it does not name you.',
      },
      updatedAgo: 2 * 60 * MINUTE,
      horizon: 'short',
      score: 74,
      rationale: 'A review request in #eng-reviews; Sam cannot merge until you look again.',
    }),
    entry(now, {
      kind: 'github-pr',
      externalId: 'northwind/web#912',
      title: 'Debounce the search box on the orders page',
      summary:
        'Your PR. Waits 250 ms after the last keystroke before querying, which cuts search traffic by about 80%.',
      workspaceKey: 'northwind/web',
      metadata: {
        status: 'Approved',
        ci: 'passing',
        author: 'you',
        role: 'author',
        draft: false,
        createdAt: ago(now, 2 * DAY),
        repo: 'northwind/web',
        approvedBy: 'mira-k,jo-lee',
        approvals: 2,
        mergeState: 'clean',
        mergeMethods: 'squash',
        baseRef: 'main',
        branch: 'web-301-debounce-search',
      },
      updatedAgo: 90 * MINUTE,
      horizon: 'short',
      score: 73,
      rationale: 'Your PR is approved with green CI; merging it is a one-click win.',
    }),
    entry(now, {
      kind: 'jira',
      externalId: 'WEB-301',
      title: 'Orders search fires a request on every keystroke',
      summary: 'Typing a 12-character order number sends 12 searches. Debounce the box.',
      workspaceKey: 'WEB',
      metadata: { status: 'In Review', priority: 'Medium', sprint: 'Sprint 48' },
      updatedAgo: 120 * MINUTE,
      horizon: 'short',
      score: 72,
      rationale: 'In review; its PR is approved and ready to merge.',
    }),
    entry(now, {
      kind: 'github-pr',
      externalId: 'northwind/api#1301',
      title: 'WEB-301: rate-limit the orders search endpoint',
      summary: 'Your draft. Returns 429 past 10 searches a second per shopper, so an old client cannot flood search.',
      workspaceKey: 'northwind/api',
      metadata: {
        status: 'Draft',
        ci: 'passing',
        author: 'you',
        role: 'author',
        draft: true,
        createdAt: ago(now, 1 * DAY),
        repo: 'northwind/api',
        approvedBy: '',
        approvals: 0,
        mergeState: 'draft',
        mergeMethods: 'squash',
        baseRef: 'main',
        branch: 'web-301-search-rate-limit',
      },
      updatedAgo: 6 * 60 * MINUTE,
      horizon: 'short',
      score: 60,
      rationale: 'Your draft for WEB-301; the server half of the search fix.',
    }),
    entry(now, {
      kind: 'alert',
      externalId: 'sentry-issue:STOREFRONT-WEB-3F1',
      title: "TypeError: Cannot read properties of undefined (reading 'total') in CartSummary",
      summary:
        'New since this morning: 312 events from 140 shoppers, all on the cart page after applying a promo code.',
      metadata: {
        provider: 'sentry',
        alertType: 'sentry-issue',
        alertId: 'STOREFRONT-WEB-3F1',
        status: 'unresolved',
        severity: 'error',
        team: 'storefront',
      },
      updatedAgo: 4 * 60 * MINUTE,
      horizon: 'short',
      score: 72,
      rationale: 'Unresolved Sentry issue for storefront, hitting shoppers who use promo codes.',
    }),
    entry(now, {
      kind: 'slack',
      externalId: 'C05ASKSTORE-1765',
      title: 'Leo Martin: "Is the promo banner meant to show for logged-out shoppers?"',
      summary: 'Support asked in #ask-storefront after two customers reported the banner. Nobody has answered yet.',
      metadata: {
        channel: '#ask-storefront',
        from: 'Leo Martin',
        replies: 0,
        onCall: true,
        certainty: 85,
        certaintyReason: 'An unanswered question in your on-call channel.',
      },
      updatedAgo: 70 * MINUTE,
      horizon: 'short',
      score: 71,
      rationale: 'An on-call question in #ask-storefront with no answer for an hour.',
    }),
    entry(now, {
      kind: 'jira',
      externalId: 'PLAT-497',
      title: 'Rate-limit the bulk export endpoint',
      summary:
        'Bulk exports can pin a database replica for minutes. Add a per-tenant token bucket and return 429 with Retry-After.',
      workspaceKey: 'PLAT',
      metadata: { status: 'To Do', priority: 'High', assignment: 'unassigned', sprint: 'Sprint 48' },
      updatedAgo: 3 * DAY,
      horizon: 'short',
      score: 70,
      rationale: 'Ready to pick up: first in the sprint column and close to your API work.',
    }),
    entry(now, {
      kind: 'github-pr',
      externalId: 'northwind/infra#212',
      title: 'Bump the Terraform AWS provider to 6.x',
      summary: 'Provider upgrade with the plan output attached. The author pushed fixes for the IAM policy drift.',
      workspaceKey: 'northwind/infra',
      metadata: {
        status: 'Review requested',
        ci: 'pending',
        author: 'jo-lee',
        role: 'review-requested',
        draft: false,
        createdAt: ago(now, 5 * DAY),
        repo: 'northwind/infra',
        approvedBy: '',
        approvals: 0,
        mergeState: 'behind',
        mergeMethods: 'merge,rebase',
        baseRef: 'production',
      },
      updatedAgo: 25 * MINUTE,
      horizon: 'short',
      score: 64,
      rationale: 'Back from park: the author pushed new commits since you set it aside.',
      changedSincePark: true,
    }),
    entry(now, {
      kind: 'github-issue',
      externalId: 'northwind/api#1302',
      title: 'Flaky: dispatcher_spec times out on CI',
      summary:
        'Fails roughly one run in five on the Linux runners. Looks like a race between the fake clock and the worker pool.',
      workspaceKey: 'northwind/api',
      metadata: { status: 'Open', labels: 'flaky, ci' },
      updatedAgo: 6 * DAY,
      horizon: 'short',
      score: 58,
      rationale: 'Assigned to you and slows every PR in the repo.',
    }),
    entry(now, {
      kind: 'slack',
      externalId: 'D02RAVI-88',
      title: 'Ravi Patel: "Quick question on the on-call handoff doc"',
      summary: 'Ravi asked whether the handoff doc should list the paging policy or link to it.',
      metadata: {
        channel: 'DM',
        from: 'Ravi Patel',
        replies: 0,
        certainty: 100,
        certaintyReason: 'A DM to you, unanswered.',
      },
      updatedAgo: 3 * 60 * MINUTE,
      horizon: 'short',
      score: 52,
      rationale: 'A quick DM, but nothing waits on the answer.',
    }),
    entry(now, {
      kind: 'github-pr',
      externalId: 'northwind/api#1279',
      title: 'Move webhook signing keys to the secrets manager',
      summary:
        'Your PR. Approved last week, but main has since changed the same config loader, so it no longer merges cleanly.',
      workspaceKey: 'northwind/api',
      metadata: {
        status: 'Approved',
        ci: 'passing',
        author: 'you',
        role: 'author',
        draft: false,
        createdAt: ago(now, 12 * DAY),
        repo: 'northwind/api',
        approvedBy: 'dana-o',
        approvals: 1,
        mergeState: 'dirty',
        mergeMethods: 'squash,merge,rebase',
        baseRef: 'main',
      },
      updatedAgo: 4 * DAY,
      horizon: 'long',
      score: 47,
      rationale: 'Approved, but it conflicts with main; rebase it when you next touch the API.',
    }),
    entry(now, {
      kind: 'jira',
      externalId: 'OPS-77',
      title: 'Rotate the staging database credentials',
      summary: 'Quarterly rotation. Runbook in the ops wiki; needs a 10 minute maintenance window.',
      workspaceKey: 'OPS',
      metadata: { status: 'In QA', priority: 'Medium', due: day(now, 9) },
      updatedAgo: 8 * DAY,
      horizon: 'long',
      score: 44,
      rationale: 'Due next week; quick, and no one is blocked.',
    }),
    entry(now, {
      kind: 'jira',
      externalId: 'PLAT-455',
      title: 'Write an ADR for event schema versioning',
      summary: 'Decide between envelope versioning and a schema registry before the events team starts on v2.',
      workspaceKey: 'PLAT',
      metadata: { status: 'In Progress', priority: 'Low' },
      updatedAgo: 12 * DAY,
      horizon: 'long',
      score: 31,
      rationale: 'Long-running design work; you bumped it down until after the release.',
    }),
    entry(now, {
      kind: 'github-issue',
      externalId: 'northwind/web#861',
      title: 'Keyboard focus is lost after closing the command palette',
      summary: 'Focus returns to the body instead of the element that opened the palette.',
      workspaceKey: 'northwind/web',
      metadata: { status: 'Open', labels: 'a11y' },
      updatedAgo: 15 * DAY,
      horizon: 'long',
      score: 22,
      rationale: 'Real but small; fits a quiet afternoon.',
    }),
    entry(now, {
      kind: 'github-issue',
      externalId: 'northwind/web#877',
      title: 'Chart colors fail contrast in dark mode',
      summary: 'Three of the eight series colors fall below 3:1 against the dark card background.',
      workspaceKey: 'northwind/web',
      metadata: { status: 'Open', labels: 'design' },
      updatedAgo: 9 * DAY,
      horizon: 'long',
      score: 18,
      rationale: 'Blocked on design tokens.',
      visibility: {
        state: 'parked',
        at: ago(now, 2 * DAY),
        reason: 'Waiting on the new design tokens',
        fingerprint: 'northwind/web#877@1',
      },
    }),
    entry(now, {
      kind: 'slack',
      externalId: 'C07INCIDENTS-311',
      title: '#incidents: "Postmortem draft for INC-311 needs your section"',
      summary: 'The incident lead asked for the timeline of the cache stampede from your side.',
      metadata: {
        channel: '#incidents',
        from: 'Priya Shah',
        replies: 5,
        certainty: 60,
        certaintyReason: 'The postmortem asks for a section from you, but others are already on it.',
      },
      updatedAgo: 20 * 60 * MINUTE,
      horizon: 'short',
      score: 48,
      rationale: 'Needed before Friday’s review.',
      visibility: { state: 'snoozed', at: ago(now, 3 * 60 * MINUTE), until: iso(tomorrowMorning) },
    }),
  ];
}

function feedbackEntry(
  n: number,
  target: SeedEntry | { item: Pick<IntakeItem, 'id' | 'kind' | 'title' | 'metadata'> },
  direction: BumpDirection,
  reason: string,
  createdAt: IsoDate,
  active = true,
): PriorityFeedback {
  const { id, kind, title, metadata } = target.item;
  return {
    id: `fb-seed-${n}` as FeedbackId,
    itemId: id,
    itemSnapshot: { kind, title, metadata },
    direction,
    reason,
    createdAt,
    active,
  };
}

function seedFeedback(now: Date, entries: SeedEntry[]): PriorityFeedback[] {
  const find = (externalId: string): SeedEntry => {
    const found = entries.find((candidate) => candidate.item.externalId === externalId);
    if (!found) throw new Error(`seed has no ${externalId}`);
    return found;
  };
  const retired = {
    item: { id: itemId('jira', 'DOC-12'), kind: 'jira' as const, title: 'Update the API style guide', metadata: {} },
  };
  return [
    feedbackEntry(1, find('PLAT-482'), 'up', 'Blocks the 4.2 release', ago(now, 2 * DAY)),
    feedbackEntry(2, find('northwind/web#877'), 'down', 'Waiting on the new design tokens', ago(now, 2 * DAY)),
    feedbackEntry(3, find('PLAT-455'), 'down', 'After the 4.2 release', ago(now, 4 * DAY)),
    feedbackEntry(4, find('northwind/api#1287'), 'up', 'Mira is blocked until I review', ago(now, 5 * DAY)),
    feedbackEntry(5, retired, 'down', 'Docs tickets can wait a sprint', ago(now, 21 * DAY), false),
  ];
}

export type FakeScenario = 'default' | 'heuristic' | 'first-run';

export const parseScenario = (value: string | null): FakeScenario =>
  value === 'heuristic' || value === 'first-run' ? value : 'default';

export function seed(now: Date, scenario: FakeScenario): Seed {
  const entries = seedEntries(now);
  const base: Seed = {
    entries,
    feedback: seedFeedback(now, entries),
    sources: {
      jira: { state: 'ok', finishedAt: ago(now, 4 * MINUTE), count: 4 },
      slack: {
        state: 'error',
        finishedAt: ago(now, 4 * MINUTE),
        message: 'Slack scout timed out after 90 s. Showing the last good list.',
      },
      github: { state: 'ok', finishedAt: ago(now, 4 * MINUTE), count: 8 },
      alerts: { state: 'ok', finishedAt: ago(now, 4 * MINUTE), count: 2 },
    },
    lastRefreshedAt: ago(now, 4 * MINUTE),
    rankedBy: 'claude',
    rankingNotice: null,
  };
  switch (scenario) {
    case 'default':
      return base;
    case 'heuristic':
      return {
        ...base,
        rankedBy: 'heuristic',
        rankingNotice: 'Claude ranking failed (rate limited), so this order comes from priority and due dates.',
      };
    case 'first-run':
      return {
        entries: [],
        feedback: [],
        sources: {
          jira: { state: 'needs-setup', hint: 'Connect the Atlassian connector in Claude Code, then refresh.' },
          slack: { state: 'needs-setup', hint: 'Connect the Slack connector in Claude Code, then refresh.' },
          github: { state: 'idle' },
          alerts: { state: 'needs-setup', hint: 'Set your team in Settings → On-Call' },
        },
        lastRefreshedAt: null,
        rankedBy: null,
        rankingNotice: null,
      };
  }
}

/** What a refresh "finds": the full seed, minus sources that still need setup. */
export function refreshedEntries(now: Date, sources: IntakeSnapshot['sources']): SeedEntry[] {
  return seedEntries(now).filter((candidate) => sources[candidate.item.sourceId].state !== 'needs-setup');
}

export const seedSettings = (scenario: FakeScenario): AppSettings => ({
  models: { fetch: 'claude-sonnet-5-5', rank: 'claude-opus-5-5' },
  terminalApp: 'herdr',
  pickUpSkill: '/personal_scripts:pick-up-ticket',
  qaPrompt:
    'QA <TICKET> using the description as a guide on what needs to be satisfied. Prioritize production if possible. Let me know if you need credentials.',
  multiRepoFolder: '~/git/multirepo_projects',
  reviewChannel: scenario === 'first-run' ? 'gg-devs' : 'eng-reviews',
  slackCertaintyThreshold: 50,
  repoFolders: scenario === 'first-run' ? ['~/git', '~/src', '~/git_personal'] : ['~/git'],
  workspaceMap:
    scenario === 'first-run'
      ? {}
      : { 'northwind/api': '/Users/you/git/api', PLAT: '/Users/you/git/platform', OPS: '/Users/you/git/ops-runbooks' },
  autoRefresh: { free: 5, claude: null },
  priorities: { before: [], after: [] },
  statusTranslations: DEFAULT_STATUS_TRANSLATIONS,
  theme: 'default',
  focus: [],
  collapsedGroups: [],
  onCall:
    scenario === 'first-run'
      ? { channels: ['ask-grownups-growth-squad'], teams: [] }
      : { channels: ['ask-storefront'], teams: ['storefront'] },
  ignoredReviewers: ['wott-pr-approver'],
  rowControls: { bump: true, park: true, pin: true, snooze: true },
  workspaceChime: true,
  planningFolder: '~/Documents/Sagelight Planning',
  pet: null,
  unlockedPets: [],
  factoryLayout: DEFAULT_FACTORY_LAYOUT,
  jira: { site: null, email: null },
  setupDone: true,
  hasApiKey: false,
  hasJiraToken: false,
});

export const seedPrerequisites = (): Prerequisite[] => [
  { id: 'claude', ok: true, detail: 'version 2.4.1, logged in', fixHint: null },
  { id: 'gh', ok: false, detail: 'gh is installed but not logged in', fixHint: 'gh auth login' },
  { id: 'repos', ok: true, detail: '12 git repos in ~/git', fixHint: null },
];

/** What the fake prompt bar adds when asked to add something: a ticket the seed does not hold. */
export const assistantAddition = (now: Date): IntakeItem =>
  entry(now, {
    kind: 'jira',
    externalId: 'WEB-412',
    title: 'Checkout button submits twice on slow networks',
    summary: 'Double charges on 3G: the button stays enabled until the payment call returns.',
    workspaceKey: 'WEB',
    metadata: { key: 'WEB-412', status: 'To Do', priority: 'High', sprint: null, due: null, assignment: 'assigned' },
    updatedAgo: 3 * 60 * MINUTE,
    horizon: 'short',
    score: 70,
    rationale: 'You added it from the prompt bar.',
  }).item;
