import { describe, expect, it } from 'vitest';
import type { IntakeItem, IsoDate, OpenSessions } from '@shared/domain';
import {
  launchPurpose,
  linkedPullRequests,
  mergeablePullRequest,
  moreActions,
  offersStart,
  parentSession,
  primaryAction,
  primaryHint,
  primaryPresentation,
  type PrimaryAction,
} from './item-launch';
import { testItem } from './test-entries';

const ticket = testItem('jira', 'PLAT-482');
const message = testItem('slack', 'C1-2');
const others = [
  testItem('github-pr', 'web#4', { ci: 'failing' }),
  testItem('github-issue', 'api#3'),
  testItem('alert', 'datadog:9'),
];

describe('offersStart', () => {
  it('offers Start on a Jira ticket and a Slack message', () => {
    expect(offersStart(ticket)).toBe(true);
    expect(offersStart(message)).toBe(true);
  });

  it('offers no Start on PRs, issues or alerts', () => {
    for (const item of others) expect(offersStart(item)).toBe(false);
  });
});

describe('launchPurpose', () => {
  it('QAs a ticket In QA and starts every other ticket and message', () => {
    expect(launchPurpose(testItem('jira', 'PLAT-1', { status: ' in QA ' }))).toBe('qa');
    expect(launchPurpose(testItem('jira', 'PLAT-1', { status: 'In Review' }))).toBe('pick-up');
    expect(launchPurpose(ticket)).toBe('pick-up');
    expect(launchPurpose(message)).toBe('pick-up');
    for (const item of others) expect(launchPurpose(item)).toBeNull();
  });
});

const inReview = testItem('jira', 'PLAT-482', { status: 'In Review' });

/** A PR in a state GitHub would merge, approved by a person, unless overridden. */
const pr = (externalId: string, metadata: IntakeItem['metadata'] = {}, title = `PR ${externalId}`): IntakeItem => ({
  ...testItem('github-pr', externalId, {
    branch: 'main-work',
    mergeState: 'clean',
    mergeMethods: 'squash,merge',
    approvedBy: 'ana',
    approvals: 1,
    draft: false,
    ...metadata,
  }),
  title,
});

describe('linkedPullRequests', () => {
  it('links PRs whose title or branch names the key, in any case, and not a longer key', () => {
    const byTitle = pr('web#1', {}, 'PLAT-482: fix the login timeout');
    const byBranch = pr('web#2', { branch: 'plat-482-login' });
    const longer = pr('web#3', { branch: 'PLAT-4821-other' }, 'XPLAT-482 elsewhere');
    expect(linkedPullRequests(inReview, [byTitle, byBranch, longer, message])).toEqual([byTitle, byBranch]);
  });
});

describe('mergeablePullRequest', () => {
  const linked = (metadata: IntakeItem['metadata']) => pr('web#1', { branch: 'PLAT-482', ...metadata });

  it('offers the first allowed method of an approved, mergeable linked PR', () => {
    const ready = linked({ mergeMethods: 'merge,rebase' });
    expect(mergeablePullRequest(inReview, [ready])).toEqual({ pr: ready, method: 'merge' });
  });

  it.each([
    ['not In Review', testItem('jira', 'PLAT-482', { status: 'In QA' }), {}],
    ['no human approval', inReview, { approvedBy: '', approvals: 0 }],
    ['only an ignored reviewer approved', inReview, { approvedBy: '', approvals: 0, ignoredApprovers: 'bot' }],
    ['blocked by GitHub', inReview, { mergeState: 'blocked' }],
    ['conflicts', inReview, { mergeState: 'dirty' }],
    ['a draft', inReview, { draft: true }],
  ])('offers nothing when %s', (_label, ticketItem, metadata) => {
    expect(mergeablePullRequest(ticketItem, [linked(metadata)])).toBeNull();
  });
});

describe('primaryAction', () => {
  const none: OpenSessions = {};

  it('leads with Merge PR, then Resume, then QA or Start', () => {
    const ready = pr('web#1', { branch: 'PLAT-482' });
    const open: OpenSessions = { [inReview.id]: ['pick-up'] };
    expect(primaryAction(inReview, [ready], open)).toEqual({ kind: 'merge', pr: ready, method: 'squash' });
    expect(primaryAction(inReview, [], open)).toEqual({ kind: 'resume', purpose: 'pick-up' });
    expect(primaryAction(inReview, [], none)).toEqual({ kind: 'launch', purpose: 'pick-up' });
  });

  it('resumes only a session for what the ticket needs now', () => {
    const inQa = testItem('jira', 'PLAT-482', { status: 'In QA' });
    expect(primaryAction(inQa, [], { [inQa.id]: ['pick-up'] })).toEqual({ kind: 'launch', purpose: 'qa' });
    expect(primaryAction(inQa, [], { [inQa.id]: ['qa'] })).toEqual({ kind: 'resume', purpose: 'qa' });
  });

  it("leads with Remove from Intake on a Done or Won't Do ticket the owner added, keeping what led before", () => {
    const at = '2026-12-10T09:00:00.000Z' as IsoDate;
    const done = testItem('jira', 'PLAT-9', { status: 'Done' });
    const open: OpenSessions = { [done.id]: ['pick-up'] };
    expect(primaryAction(done, [], open, at)).toEqual({
      kind: 'remove',
      under: { kind: 'resume', purpose: 'pick-up' },
    });
    expect(primaryAction(done, [], none, at)).toEqual({
      kind: 'remove',
      under: { kind: 'launch', purpose: 'pick-up' },
    });
    const wontDo = testItem('jira', 'PLAT-10', { status: "Won't Do" });
    expect(primaryAction(wontDo, [], none, at)?.kind).toBe('remove');
  });

  it('keeps Resume on a Done ticket the owner did not add, and on an added ticket not yet done', () => {
    const at = '2026-12-10T09:00:00.000Z' as IsoDate;
    const done = testItem('jira', 'PLAT-9', { status: 'Done' });
    expect(primaryAction(done, [], { [done.id]: ['pick-up'] })).toEqual({ kind: 'resume', purpose: 'pick-up' });
    expect(primaryAction(inReview, [], { [inReview.id]: ['pick-up'] }, at)).toEqual({
      kind: 'resume',
      purpose: 'pick-up',
    });
  });

  it('has nothing for issues and alerts', () => {
    for (const item of others.slice(1)) expect(primaryAction(item, [], none)).toBeNull();
  });

  it('merges a PR row GitHub would merge, with its first allowed method', () => {
    const clean = pr('web#1', { mergeMethods: 'merge,squash' });
    expect(primaryAction(clean, [], none)).toEqual({ kind: 'merge', pr: clean, method: 'squash' });
  });

  it('shows Merge disabled, with the reason, on a PR row GitHub would refuse', () => {
    expect(primaryAction(pr('web#1', { mergeState: 'dirty' }), [], none)).toEqual({
      kind: 'merge-blocked',
      reason: 'Has conflicts',
    });
  });

  it("marks the owner's own draft ready, and offers nothing on someone else's", () => {
    const mine = pr('web#1', { draft: true, role: 'author' });
    expect(primaryAction(mine, [], none)).toEqual({ kind: 'mark-ready', pr: mine });
    expect(primaryAction(pr('web#2', { draft: true, role: 'review-requested' }), [], none)).toBeNull();
  });
});

describe('primaryAction on a PR with comments waiting on the owner', () => {
  const none: OpenSessions = {};
  /** The owner's own PR, one bot comment waiting on them. */
  const waiting = (metadata: IntakeItem['metadata'] = {}) =>
    pr('web#1', { role: 'author', unanswered: 1, unansweredFrom: 'coderabbitai', ...metadata });

  it('leads with Review Comments, keeping Merge, Merge blocked or Mark Ready to go under the +', () => {
    const clean = waiting();
    expect(primaryAction(clean, [], none)).toEqual({
      kind: 'review-comments',
      pr: clean,
      into: null,
      under: { kind: 'merge', pr: clean, method: 'squash' },
    });
    expect(primaryAction(waiting({ mergeState: 'dirty' }), [], none)).toMatchObject({
      kind: 'review-comments',
      under: { kind: 'merge-blocked', reason: 'Has conflicts' },
    });
    const draft = waiting({ draft: true });
    expect(primaryAction(draft, [], none)).toMatchObject({ kind: 'review-comments', under: { kind: 'mark-ready' } });
  });

  it('sends it to a session open on the ticket the PR nests under, whatever the ticket leads with, else the PR’s own', () => {
    // GG-1300's shape: the ticket is In Review and leads with Merge PR, its Start session still open.
    const nested = waiting({ branch: 'bugfix/PLAT-482_LockGrade' });
    const items = [inReview, nested];
    const started: OpenSessions = { [inReview.id]: ['pick-up'] };
    expect(primaryAction(inReview, items, started)?.kind).toBe('merge');
    expect(primaryAction(nested, items, started)).toMatchObject({ kind: 'review-comments', into: inReview });

    const own: OpenSessions = { [nested.id]: ['review-comments'] };
    expect(primaryAction(nested, items, own)).toMatchObject({ into: nested });
    expect(primaryAction(nested, items, { ...own, [inReview.id]: ['qa'] })).toMatchObject({ into: inReview });
    expect(primaryAction(nested, items, none)).toMatchObject({ into: null });
  });

  it('keeps Merge on a PR with nothing waiting, and on someone else’s PR', () => {
    expect(primaryAction(waiting({ unanswered: 0 }), [], none)?.kind).toBe('merge');
    expect(primaryAction(waiting({ role: 'review-requested' }), [], none)?.kind).toBe('merge');
  });

  it('says where the comments get answered', () => {
    const nested = waiting({ branch: 'plat-482-retry' });
    const items = [inReview, nested];
    expect(primaryHint(primaryAction(nested, items, { [inReview.id]: ['pick-up'] })!, nested)).toBe(
      "have PLAT-482's Claude session answer the comments waiting on you",
    );
    expect(primaryHint(primaryAction(nested, items, { [nested.id]: ['review-comments'] })!, nested)).toBe(
      'have its Claude session answer the comments waiting on you',
    );
    expect(primaryHint(primaryAction(nested, items, none)!, nested)).toBe(
      'open Claude to answer the comments on web#1',
    );
  });
});

describe('parentSession', () => {
  const nested = pr('web#1', { branch: 'plat-482-retry' });

  it('is the ticket a PR nests under while any Claude session is open on it', () => {
    expect(parentSession(nested, [inReview, nested], { [inReview.id]: ['pick-up'] })).toBe(inReview);
    expect(parentSession(nested, [inReview, nested], { [inReview.id]: ['qa'] })).toBe(inReview);
  });

  it('is null with no session open on the ticket, for a PR naming no ticket, and for a ticket', () => {
    expect(parentSession(nested, [inReview, nested], {})).toBeNull();
    expect(parentSession(nested, [inReview, nested], { [nested.id]: ['review-comments'] })).toBeNull();
    const lone = pr('web#2');
    expect(parentSession(lone, [inReview, lone], { [inReview.id]: ['pick-up'] })).toBeNull();
    expect(parentSession(inReview, [inReview], { [inReview.id]: ['pick-up'] })).toBeNull();
  });
});

describe('moreActions', () => {
  it("offers a PR's other merge methods, then Copy Review Request Message, then Close on the owner's own PR", () => {
    const mine = pr('web#1', { role: 'author', mergeMethods: 'squash,merge,rebase' });
    expect(moreActions(mine, primaryAction(mine, [], {}), null)).toEqual([
      { type: 'merge', method: 'merge' },
      { type: 'merge', method: 'rebase' },
      { type: 'copy-review-request' },
      { type: 'close' },
    ]);
  });

  it('offers Review with each worker app, then Copy Review Request Message, on a PR the owner is asked to review, even a blocked one', () => {
    const blocked = pr('web#1', { role: 'review-requested', mergeState: 'blocked' });
    expect(moreActions(blocked, primaryAction(blocked, [], {}), null)).toEqual([
      { type: 'launch-with', purpose: 'review', app: 'iterm' },
      { type: 'launch-with', purpose: 'review', app: 'herdr' },
      { type: 'launch-with', purpose: 'review', app: 'native' },
      { type: 'copy-review-request' },
    ]);
  });

  it('offers Review in the session open on the ticket a reviewed PR nests under, in place of Review with each app', () => {
    const asked = pr('web#1', { role: 'review-requested', mergeState: 'blocked', branch: 'plat-482-cache' });
    expect(moreActions(asked, primaryAction(asked, [], {}), null, null, [], inReview)).toEqual([
      { type: 'send', purpose: 'review', ticket: inReview },
      { type: 'copy-review-request' },
    ]);
  });

  it('offers Resume Review in place of Review while its review session is open', () => {
    const asked = pr('web#1', { role: 'review-requested' });
    expect(moreActions(asked, primaryAction(asked, [], {}), null, null, ['review']).slice(0, 2)).toEqual([
      { type: 'resume', purpose: 'review' },
      { type: 'merge', method: 'merge' },
    ]);
  });

  it('puts every merge method first when Review Comments leads, then Resume Review Comments while it is open', () => {
    const mine = pr('web#1', { role: 'author', unanswered: 2 });
    expect(moreActions(mine, primaryAction(mine, [], {}), null, null, ['review-comments'])).toEqual([
      { type: 'merge', method: 'squash' },
      { type: 'merge', method: 'merge' },
      { type: 'resume', purpose: 'review-comments' },
      { type: 'copy-review-request' },
      { type: 'close' },
    ]);
  });

  it('puts Merge, disabled with the reason, or Mark Ready for Review first when Review Comments leads', () => {
    const blocked = pr('web#1', { role: 'author', unanswered: 1, mergeState: 'dirty' });
    expect(moreActions(blocked, primaryAction(blocked, [], {}), null)[0]).toEqual({
      type: 'merge-blocked',
      reason: 'Has conflicts',
    });
    const draft = pr('web#2', { role: 'author', unanswered: 1, draft: true });
    expect(moreActions(draft, primaryAction(draft, [], {}), null)[0]).toEqual({ type: 'mark-ready' });
  });

  it("offers Copy Review Request Message and Close on the owner's draft", () => {
    const draft = pr('web#1', { role: 'author', draft: true });
    expect(moreActions(draft, primaryAction(draft, [], {}), null)).toEqual([
      { type: 'copy-review-request' },
      { type: 'close' },
    ]);
  });

  const startWith = (purpose: 'pick-up' | 'qa') =>
    (['iterm', 'herdr', 'native'] as const).map((app) => ({ type: 'launch-with', purpose, app }));

  it("offers Assign To… then Close Ticket as Won't Do on every Jira ticket, never on another row, then Start with each terminal app", () => {
    expect(moreActions(ticket, { kind: 'launch', purpose: 'pick-up' }, null)).toEqual([
      { type: 'assign-ticket' },
      { type: 'close-wont-do' },
      ...startWith('pick-up'),
    ]);
    expect(moreActions(testItem('slack', 'C1:1'), { kind: 'launch', purpose: 'pick-up' }, null)).toEqual(
      startWith('pick-up'),
    );
  });

  it('puts Resume first under the + when Remove from Intake leads, and does not offer Remove twice', () => {
    const at = '2026-12-10T09:00:00.000Z' as IsoDate;
    const done = testItem('jira', 'PLAT-9', { status: 'Done' });
    const resumeLed = moreActions(done, primaryAction(done, [], { [done.id]: ['pick-up'] }, at), at);
    expect(resumeLed[0]).toEqual({ type: 'resume', purpose: 'pick-up' });
    expect(resumeLed).not.toContainEqual({ type: 'remove' });
    const startLed = moreActions(done, primaryAction(done, [], {}, at), at);
    expect(startLed).not.toContainEqual(expect.objectContaining({ type: 'resume' }));
    expect(startLed.slice(-3)).toEqual(startWith('pick-up'));
  });

  const back = (to: string, api = false) => ({
    type: 'step-ticket',
    to,
    back: true,
    ...(api ? {} : { needsApi: true }),
  });
  const forward = (to: string, api = false) => ({
    type: 'step-ticket',
    to,
    back: false,
    ...(api ? {} : { needsApi: true }),
  });
  const tail = [{ type: 'assign-ticket' }, { type: 'close-wont-do' }];

  it('offers Move Ticket to In Review on a ticket In Progress, and Move to In QA (plain, and and Assign) on one In Review, first, then the step back', () => {
    const started = testItem('jira', 'PLAT-7', { status: ' In Progress ' });
    expect(moreActions(started, null, null)).toEqual([
      { type: 'move-ticket', to: 'in-review' },
      back('selected'),
      ...tail,
    ]);
    const reviewing = testItem('jira', 'PLAT-8', { status: 'In Review' });
    expect(moreActions(reviewing, null, null)).toEqual([
      { type: 'move-ticket', to: 'in-qa' },
      { type: 'move-ticket', to: 'in-qa', assign: true },
      back('in-progress'),
      ...tail,
    ]);
    const inQa = testItem('jira', 'PLAT-10', { status: 'In QA' });
    expect(moreActions(inQa, null, null)).toEqual([{ type: 'move-ticket', to: 'done' }, back('in-review'), ...tail]);
  });

  it('offers the steps out of Backlog and Selected for Development, and only back from Done', () => {
    expect(moreActions(testItem('jira', 'PLAT-1', { status: 'Backlog' }), null, null)).toEqual([
      forward('selected'),
      ...tail,
    ]);
    expect(moreActions(testItem('jira', 'PLAT-2', { status: 'Selected for Development' }), null, null)).toEqual([
      forward('in-progress'),
      back('to-do'),
      ...tail,
    ]);
    expect(moreActions(testItem('jira', 'PLAT-3', { status: 'Done' }), null, null)).toEqual([back('in-qa'), ...tail]);
  });

  it("offers no step on a ticket off the flow: Won't Do, Icebox, or a status Sagelight does not know", () => {
    for (const status of ["Won't Do", 'Icebox', 'Blocked']) {
      expect(moreActions(testItem('jira', 'PLAT-9', { status }), null, null)).toEqual(tail);
    }
  });

  it('enables the steps only when the Jira API is set up for the ticket’s own site', () => {
    const selected = testItem('jira', 'PLAT-2', { status: 'Selected for Development' });
    const site = new URL(selected.url).host;
    expect(moreActions(selected, null, null, site)).toEqual([
      forward('in-progress', true),
      back('to-do', true),
      ...tail,
    ]);
    expect(moreActions(selected, null, null, 'elsewhere.atlassian.net')).toEqual([
      forward('in-progress'),
      back('to-do'),
      ...tail,
    ]);
  });

  it('reads the status main translated, over the name', () => {
    const doing = testItem('jira', 'PLAT-7', { status: 'Doing', ideStatus: 'in-progress' });
    expect(moreActions(doing, null, null)[0]).toEqual({ type: 'move-ticket', to: 'in-review' });
    const untranslated = testItem('jira', 'PLAT-8', { status: 'In Review', ideStatus: null });
    expect(moreActions(untranslated, null, null)).toEqual([{ type: 'assign-ticket' }, { type: 'close-wont-do' }]);
  });

  it('offers QA with each terminal app when QA leads, and no Start with while a session is open', () => {
    expect(moreActions(ticket, { kind: 'launch', purpose: 'qa' }, null)).toEqual([
      { type: 'assign-ticket' },
      { type: 'close-wont-do' },
      ...startWith('qa'),
    ]);
    expect(moreActions(ticket, { kind: 'resume', purpose: 'pick-up' }, null)).toEqual([
      { type: 'assign-ticket' },
      { type: 'close-wont-do' },
    ]);
  });

  it('offers Remove on an item the owner added', () => {
    const added = '2026-12-07T09:00:00.000Z' as IsoDate;
    expect(moreActions(testItem('slack', 'C1:1'), null, added)).toEqual([{ type: 'remove' }]);
    expect(moreActions(ticket, null, added)).toEqual([
      { type: 'assign-ticket' },
      { type: 'close-wont-do' },
      { type: 'remove' },
    ]);
  });
});

describe('primaryPresentation', () => {
  const ready = pr('web#1');
  it.each<[PrimaryAction, IntakeItem, string]>([
    [{ kind: 'merge', pr: ready, method: 'squash' }, ready, 'Merge'],
    [{ kind: 'merge', pr: ready, method: 'squash' }, inReview, 'Merge PR'],
    [{ kind: 'merge-blocked', reason: 'Has conflicts' }, ready, 'Merge'],
    [{ kind: 'mark-ready', pr: ready }, ready, 'Mark Ready for Review'],
    [{ kind: 'resume', purpose: 'pick-up' }, ticket, 'Resume'],
    [{ kind: 'launch', purpose: 'qa' }, ticket, 'QA'],
    [{ kind: 'launch', purpose: 'pick-up' }, ticket, 'Start'],
    [
      { kind: 'review-comments', pr: ready, into: null, under: { kind: 'merge', pr: ready, method: 'squash' } },
      ready,
      'Review Comments',
    ],
  ])('labels %o on that row %#', (action, item, label) => {
    expect(primaryPresentation(action, item).label).toBe(label);
  });
});
