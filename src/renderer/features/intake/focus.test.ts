import { describe, expect, it } from 'vitest';
import type { FocusId, IntakeEntry, IsoDate, OpenSessions } from '@shared/domain';
import {
  steppedAway,
  focusCount,
  finishWhatYouStarted,
  focusGroups,
  isPinned,
  slackHidden,
  workingOn,
  PINNED_CERTAINTY,
  shownEntries,
  shownGroups,
  showsGroupHeaders,
  type FocusGroup,
} from './focus';
import { DEFAULT_FILTERS, selectVisibleEntries } from './selectors';
import { testEntry, testSnapshot } from './test-entries';

const ticket = testEntry('jira', 'PLAT-1');
const onCallQuestion = testEntry('slack', 'C1/1', { metadata: { onCall: true } });
const review = testEntry('github-pr', 'acme/api#1', { metadata: { role: 'review-requested' } });
const sprintTicket = testEntry('jira', 'PLAT-2', { metadata: { sprint: 'Sprint 48' } });
const newerPr = testEntry('github-pr', 'acme/web#2', {
  metadata: { role: 'author', draft: false, createdAt: '2026-12-03T09:00:00.000Z' },
});
const dm = testEntry('slack', 'D1/1', { metadata: { isDm: true, onCall: false } });
const alert = testEntry('alert', 'datadog-monitor:7', { metadata: { alertType: 'datadog-monitor' } });
const olderPr = testEntry('github-pr', 'acme/web#3', {
  metadata: { role: 'author', draft: false, createdAt: '2026-11-01T09:00:00.000Z' },
});
const draftPr = testEntry('github-pr', 'acme/web#4', {
  metadata: { role: 'author', draft: true, createdAt: '2026-10-01T09:00:00.000Z' },
});
const issue = testEntry('github-issue', 'acme/web#5');

/** Display order, as the ranking and bumps left it. */
const entries = [ticket, onCallQuestion, review, sprintTicket, newerPr, dm, alert, olderPr, draftPr, issue];

const shape = (groups: FocusGroup[]) =>
  groups.map((group) => [group.id, group.entries.map((entry) => entry.item.externalId)]);
const ids = (...list: IntakeEntry[]) => list.map((entry) => entry.item.externalId);
const grouped = (selected: FocusId[]) => shape(focusGroups(entries, selected));

describe('focusGroups', () => {
  it('with no focus, keeps one group in display order: the owner’s open PRs get no section of their own', () => {
    expect(grouped([])).toEqual([['rest', ids(...entries)]]);
  });

  it('Features pulls up Jira work and GitHub issues, sprint work first', () => {
    expect(grouped(['features'])).toEqual([
      ['features', ids(sprintTicket, ticket, issue)],
      ['rest', ids(onCallQuestion, review, newerPr, dm, alert, olderPr, draftPr)],
    ]);
  });

  it('Support pulls up the PRs waiting on the owner’s review', () => {
    expect(grouped(['support'])).toEqual([
      ['support', ids(review)],
      ['rest', ids(ticket, onCallQuestion, sprintTicket, newerPr, dm, alert, olderPr, draftPr, issue)],
    ]);
  });

  it('Support also pulls up Slack review requests, and no other Slack message', () => {
    const request = testEntry('slack', 'C2/1', { metadata: { isDm: false, onCall: false, reviewRequest: true } });

    expect(shape(focusGroups([dm, request, ticket, review], ['support']))).toEqual([
      ['support', ids(request, review)],
      ['rest', ids(dm, ticket)],
    ]);
  });

  it('On-Call pulls up on-call channel questions and alerts, not other Slack messages', () => {
    expect(grouped(['on-call'])).toEqual([
      ['on-call', ids(onCallQuestion, alert)],
      ['rest', ids(ticket, review, sprintTicket, newerPr, dm, olderPr, draftPr, issue)],
    ]);
  });

  it('with every focus, orders the groups Features, Support, On-Call however they were selected', () => {
    const expected = [
      ['features', ids(sprintTicket, ticket, issue)],
      ['support', ids(review)],
      ['on-call', ids(onCallQuestion, alert)],
      ['rest', ids(newerPr, dm, olderPr, draftPr)],
    ];

    expect(grouped(['features', 'support', 'on-call'])).toEqual(expected);
    expect(grouped(['on-call', 'support', 'features'])).toEqual(expected);
  });

  it('puts each entry in exactly one group, so overlapping groups never repeat a row', () => {
    for (const selected of [[], ['features'], ['support', 'on-call'], ['features', 'support', 'on-call']] as const) {
      const flat = focusGroups(entries, selected).flatMap((group) => group.entries);

      expect(flat.toSorted((a, b) => a.item.id.localeCompare(b.item.id))).toEqual(
        entries.toSorted((a, b) => a.item.id.localeCompare(b.item.id)),
      );
    }
  });

  it('Features orders sprint work in progress or review first, then sprint work not started, then the rest', () => {
    const jira = (key: string, metadata: IntakeEntry['item']['metadata']) => testEntry('jira', key, { metadata });
    const otherTodo = jira('PLAT-10', { status: 'To Do', sprint: null });
    const sprintTodo = jira('PLAT-11', { status: 'To Do', sprint: 'Sprint 48' });
    const otherInProgress = jira('PLAT-12', { status: 'In Progress', sprint: null });
    const inReview = jira('PLAT-13', { status: 'In Review', sprint: 'Sprint 48' });
    const backlog = jira('PLAT-14', { status: 'Backlog', sprint: 'Sprint 48' });
    const inProgress = jira('PLAT-15', { status: 'In Progress', sprint: 'Sprint 48' });
    const ready = jira('PLAT-16', { status: 'To Do', sprint: 'Sprint 48', assignment: 'unassigned' });
    const ranked = [otherTodo, sprintTodo, issue, otherInProgress, inReview, backlog, inProgress, ready];

    expect(shape(focusGroups(ranked, ['features']))).toEqual([
      ['features', ids(inReview, inProgress, sprintTodo, backlog, ready, otherTodo, issue, otherInProgress)],
    ]);
  });

  it('keeps display order inside a group, so ranking and bumps still decide it', () => {
    const second = testEntry('jira', 'PLAT-3', { metadata: { sprint: 'Sprint 48' } });

    expect(shape(focusGroups([second, ticket, sprintTicket], ['features']))).toEqual([
      ['features', ids(second, sprintTicket, ticket)],
    ]);
  });

  it('groups only what the kind, horizon and hidden filters let through', () => {
    const hiddenSprint = testEntry('jira', 'PLAT-9', {
      metadata: { sprint: 'Sprint 48' },
      visibility: {
        state: 'snoozed',
        at: '2026-12-01T09:00:00.000Z' as IsoDate,
        until: '2026-12-09T09:00:00.000Z' as IsoDate,
      },
    });
    const longTicket = testEntry('jira', 'PLAT-8', { ranking: { horizon: 'long' } });
    const snapshot = testSnapshot([hiddenSprint, ...entries, longTicket]);
    const visible = (filters: Partial<typeof DEFAULT_FILTERS>) =>
      selectVisibleEntries(snapshot, { ...DEFAULT_FILTERS, ...filters });

    expect(shape(focusGroups(visible({ horizon: 'long' }), ['features']))).toEqual([['features', ids(longTicket)]]);
    expect(shape(focusGroups(visible({ kind: 'github-pr' }), ['features', 'support']))).toEqual([
      ['support', ids(review)],
      ['rest', ids(newerPr, olderPr, draftPr)],
    ]);
    expect(shape(focusGroups(visible({ hidden: true }), ['features']))).toEqual([['features', ids(hiddenSprint)]]);
  });
});

describe('showsGroupHeaders', () => {
  it('is false when nothing is pulled up, whatever the owner’s open PRs', () => {
    expect(showsGroupHeaders(focusGroups([ticket, dm, olderPr], []))).toBe(false);
    expect(showsGroupHeaders(focusGroups([dm], ['features']))).toBe(false);
  });

  it('is true once a focus pulls something up, so “Everything else” gets its header too', () => {
    expect(showsGroupHeaders(focusGroups([ticket, dm], ['features']))).toBe(true);
    expect(showsGroupHeaders(focusGroups([ticket], ['features']))).toBe(true);
  });
});

describe('shownGroups and shownEntries', () => {
  const groups = focusGroups(entries, ['features', 'support']);

  it('hide the rows of a collapsed group, so j/k skip them, and keep its header', () => {
    const shown = shownGroups(groups, ['features', 'rest']);

    expect(shown.map((group) => [group.id, group.collapsed])).toEqual([
      ['features', true],
      ['support', false],
      ['rest', true],
    ]);
    expect(ids(...shownEntries(shown))).toEqual(ids(review));
  });

  it('show every row when nothing is collapsed', () => {
    expect(shownEntries(shownGroups(groups, []))).toEqual(groups.flatMap((group) => group.entries));
  });

  it('never collapse a lone group, which has no header to expand it again', () => {
    const lone = shownGroups(focusGroups([ticket, dm], []), ['rest']);

    expect(lone.map((group) => group.collapsed)).toEqual([false]);
    expect(ids(...shownEntries(lone))).toEqual(ids(ticket, dm));
  });
});

describe('focusCount', () => {
  it('counts what each focus would pull up, whether or not it is selected', () => {
    expect([focusCount(entries, 'features'), focusCount(entries, 'support'), focusCount(entries, 'on-call')]).toEqual([
      3, 1, 2,
    ]);
  });
});

describe('the Pinned group', () => {
  const slack = (id: string, certainty: number, updatedAt = '2026-12-01T10:00:00.000Z', mention = true) => {
    const entry = testEntry('slack', id, {
      metadata: { certainty, certaintyReason: 'Invented.', isDm: false, mention },
    });
    return { ...entry, item: { ...entry.item, updatedAt: updatedAt as IsoDate } };
  };
  const sure = slack('C1/100', 100);
  const fairly = slack('C1/97', 97);
  const almost = slack('C1/94', 94);
  const newerFairly = slack('C1/97b', 97, '2026-12-02T10:00:00.000Z');

  it(`holds Slack messages asking the owner directly at ${PINNED_CERTAINTY}% or more, surest first, then newest; first even with no focus`, () => {
    expect(shape(focusGroups([ticket, fairly, almost, sure, newerFairly], []))).toEqual([
      ['pinned', ids(sure, newerFairly, fairly)],
      ['rest', ids(ticket, almost)],
    ]);
  });

  it('stays above the selected focuses', () => {
    expect(shape(focusGroups([ticket, sure, almost], ['features']))).toEqual([
      ['pinned', ids(sure)],
      ['features', ids(ticket)],
      ['rest', ids(almost)],
    ]);
  });

  it('pins nothing but Slack by certainty, and a message stored without one stays unpinned', () => {
    expect(isPinned(sure)).toBe(true);
    expect(isPinned(almost)).toBe(false);
    expect(isPinned(dm)).toBe(false);
    expect(isPinned(testEntry('jira', 'PLAT-9', { metadata: { certainty: 100 } }))).toBe(false);
  });

  it('never pins a message asked of the team, however sure the scout is; a DM counts as direct', () => {
    expect(isPinned(slack('C1/team', 100, undefined, false))).toBe(false);
    const direct = testEntry('slack', 'D1/9', { metadata: { certainty: 100, isDm: true, mention: false } });
    expect(isPinned(direct)).toBe(true);
  });

  it('puts what the owner added first, newest first, above the surest Slack message', () => {
    const added = (id: string, addedAt: string): IntakeEntry => ({
      ...testEntry('jira', id),
      addedAt: addedAt as IsoDate,
    });
    const older = added('PLAT-20', '2026-12-01T10:00:00.000Z');
    const newer = added('PLAT-21', '2026-12-02T10:00:00.000Z');

    expect(shape(focusGroups([sure, older, ticket, newer], []))).toEqual([
      ['pinned', ids(newer, older, sure)],
      ['rest', ids(ticket)],
    ]);
  });

  const pinned = (entry: IntakeEntry, on: boolean, at: string): IntakeEntry => ({
    ...entry,
    pin: { pinned: on, at: at as IsoDate },
  });

  it('pins any row the owner pins, and unpins what they unpin, an added item or a sure Slack ask included', () => {
    expect(isPinned(pinned(testEntry('alert', 'dd:1'), true, '2026-12-03T10:00:00.000Z'))).toBe(true);
    expect(isPinned(pinned(sure, false, '2026-12-03T10:00:00.000Z'))).toBe(false);
    const added = { ...testEntry('jira', 'PLAT-30'), addedAt: '2026-12-01T10:00:00.000Z' as IsoDate };
    expect(isPinned(pinned(added, false, '2026-12-03T10:00:00.000Z'))).toBe(false);
  });

  it("orders the owner's pins with what they added, newest first, above the surest Slack message", () => {
    const added = { ...testEntry('jira', 'PLAT-31'), addedAt: '2026-12-02T10:00:00.000Z' as IsoDate };
    const early = pinned(testEntry('alert', 'dd:2'), true, '2026-12-01T10:00:00.000Z');
    const late = pinned(testEntry('github-pr', 'web#9'), true, '2026-12-03T10:00:00.000Z');

    expect(shape(focusGroups([sure, early, ticket, added, late], []))).toEqual([
      ['pinned', ids(late, added, early, sure)],
      ['rest', ids(ticket)],
    ]);
  });
});

describe('slackHidden', () => {
  const on = { show: true, threshold: 50 };

  it('hides a Slack message at or under the threshold, and keeps one above it or stored without a certainty', () => {
    const at = (certainty: number) => testEntry('slack', `C1/${certainty}`, { metadata: { certainty } });

    expect(slackHidden(at(50), on)).toBe(true);
    expect(slackHidden(at(51), on)).toBe(false);
    expect(slackHidden(dm, on)).toBe(false);
    expect(slackHidden(testEntry('jira', 'PLAT-9', { metadata: { certainty: 10 } }), on)).toBe(false);
  });

  it('never hides a Slack message the owner added, whatever the scout later scores it', () => {
    const added: IntakeEntry = {
      ...testEntry('slack', 'C1/10', { metadata: { certainty: 10 } }),
      addedAt: '2026-12-07T09:00:00.000Z' as IsoDate,
    };

    expect(slackHidden(added, on)).toBe(false);
    expect(slackHidden(added, { show: false, threshold: 50 })).toBe(false);
  });

  it('hides every Slack message the owner did not add while Slack is off, and nothing else', () => {
    const off = { show: false, threshold: 0 };

    expect(slackHidden(testEntry('slack', 'C1/99', { metadata: { certainty: 99 } }), off)).toBe(true);
    expect(slackHidden(dm, off)).toBe(true);
    expect(slackHidden(testEntry('jira', 'PLAT-9'), off)).toBe(false);
  });
});

describe('workingOn', () => {
  const ticket = (status: string, assignment = 'assigned') =>
    testEntry('jira', `PLAT-${status}`, { metadata: { status, assignment } });
  const pr = (role: string) => testEntry('github-pr', `acme/web#${role}`, { metadata: { role } });

  it('lights your Jira tickets once work has started, until they are done', () => {
    expect(workingOn(ticket('In Progress'), {})).toBe(true);
    expect(workingOn(ticket('In Review'), {})).toBe(true);
    expect(workingOn(ticket('QA'), {})).toBe(true);
    expect(workingOn(ticket('To Do'), {})).toBe(false);
    expect(workingOn(ticket('Done'), {})).toBe(false);
    expect(workingOn(ticket('In Progress', 'unassigned'), {})).toBe(false);
    // Stored before Jira items carried an assignment: Intake lists only the owner's tickets once work starts.
    expect(workingOn(testEntry('jira', 'PLAT-1', { metadata: { status: 'In Progress' } }), {})).toBe(true);
  });

  it('leaves dark a started ticket nobody holds when no session is open on it', () => {
    const nobodys = testEntry('jira', 'PLAT-8', {
      metadata: { status: 'In Progress', assignment: 'assigned', noAssignee: true },
    });
    expect(workingOn(nobodys, {})).toBe(false);
  });

  it('lights a worked ticket Jira says nobody holds while a Claude session is open on it', () => {
    const nobodys: IntakeEntry = {
      ...testEntry('jira', 'PLAT-8', { metadata: { status: 'In Progress', assignment: 'assigned', noAssignee: true } }),
      workedOn: true,
    };
    expect(workingOn(nobodys, { [nobodys.item.id]: ['pick-up'] })).toBe(true);
    expect(steppedAway(nobodys, { [nobodys.item.id]: ['pick-up'] })).toBe(false);
  });

  it('leaves dark a started ticket someone else holds, even with a Claude session open on it', () => {
    const bens = testEntry('jira', 'PLAT-9', {
      metadata: { status: 'In QA', assignment: 'assigned', assignedTo: 'Ben' },
    });
    expect(workingOn(bens, {})).toBe(false);
    expect(workingOn(bens, { [bens.item.id]: ['qa'] })).toBe(false);
  });

  it('lights PRs you wrote or are asked to review', () => {
    expect(workingOn(pr('author'), {})).toBe(true);
    expect(workingOn(pr('review-requested'), {})).toBe(true);
  });

  it('lights anything with a Claude session still open, and nothing else', () => {
    const alert = testEntry('alert', 'datadog-monitor:1');
    expect(workingOn(alert, {})).toBe(false);
    expect(workingOn(alert, { [alert.item.id]: ['pick-up'] })).toBe(true);
    expect(workingOn(ticket('To Do'), { [ticket('To Do').item.id]: [] })).toBe(false);
  });

  it('lights a Slack message you added or pinned, not one the scout pinned or one you unpinned', () => {
    const at = '2026-12-11T10:00:00.000Z' as IsoDate;
    const message = testEntry('slack', 'slack:C1:1', { metadata: { isDm: true, certainty: 100 } });
    expect(workingOn({ ...message, addedAt: at }, {})).toBe(true);
    expect(workingOn({ ...message, pin: { pinned: true, at } }, {})).toBe(true);
    expect(workingOn(message, {})).toBe(false);
    expect(workingOn({ ...message, addedAt: at, pin: { pinned: false, at } }, {})).toBe(false);
  });
});

describe('steppedAway', () => {
  const worked = (metadata: Record<string, string | boolean>, workedOn = true): IntakeEntry => ({
    ...testEntry('jira', 'PLAT-7', { metadata }),
    ...(workedOn ? { workedOn } : {}),
  });

  it('lights yellow a ticket you worked on that someone else, or nobody, holds now', () => {
    expect(steppedAway(worked({ status: 'In QA', assignment: 'assigned', assignedTo: 'Ben' }), {})).toBe(true);
    expect(steppedAway(worked({ status: 'Backlog', assignment: 'unassigned' }), {})).toBe(true);
  });

  it('leaves it dark when you never worked on it, it is finished, or it is still yours', () => {
    expect(steppedAway(worked({ status: 'In QA', assignment: 'assigned', assignedTo: 'Ben' }, false), {})).toBe(false);
    expect(steppedAway(worked({ status: 'Done', assignment: 'assigned', assignedTo: 'Ben' }), {})).toBe(false);
    expect(steppedAway(worked({ status: 'In Progress', assignment: 'assigned' }), {})).toBe(false);
    expect(steppedAway(worked({ status: 'Backlog', assignment: 'assigned' }), {})).toBe(false);
  });

  it('lights yellow a worked, unfinished ticket Jira says nobody holds; dark once finished or never worked', () => {
    const nobodys = { status: 'In Progress', assignment: 'assigned', noAssignee: true };
    expect(steppedAway(worked(nobodys), {})).toBe(true);
    expect(steppedAway(worked({ ...nobodys, status: 'Done' }), {})).toBe(false);
    expect(steppedAway(worked(nobodys, false), {})).toBe(false);
  });

  it('stays yellow while a Claude session is open on a ticket someone else holds', () => {
    const entry = worked({ status: 'In QA', assignment: 'assigned', assignedTo: 'Ben' });
    expect(steppedAway(entry, { [entry.item.id]: ['qa'] })).toBe(true);
  });

  it('gives way to green while a Claude session is open on a ticket nobody holds', () => {
    const entry = worked({ status: 'Backlog', assignment: 'unassigned' });
    expect(steppedAway(entry, { [entry.item.id]: ['pick-up'] })).toBe(false);
  });
});

describe('finishWhatYouStarted', () => {
  const started = testEntry('jira', 'PLAT-3', { metadata: { status: 'In Progress', assignment: 'assigned' } });
  const pinned = (entry: IntakeEntry, at: string): IntakeEntry => ({
    ...entry,
    pin: { pinned: true, at: at as IsoDate },
  });
  const pinnedStarted = pinned(
    testEntry('jira', 'PLAT-4', { metadata: { status: 'In Review', assignment: 'assigned' } }),
    '2026-12-01T09:00:00.000Z',
  );
  const pinnedIdle = pinned(
    testEntry('jira', 'PLAT-5', { metadata: { status: 'Backlog', assignment: 'assigned' } }),
    '2026-12-02T09:00:00.000Z',
  );
  const withSession = testEntry('slack', 'C9/9');
  const sessions: OpenSessions = { [withSession.item.id]: ['pick-up'] };
  const working = (entry: IntakeEntry) => workingOn(entry, sessions);

  it('puts every green-dot row above every other in its group, keeping each side in order', () => {
    const groups = focusGroups([ticket, onCallQuestion, started, issue, withSession, pinnedIdle, pinnedStarted], []);

    expect(shape(finishWhatYouStarted(groups, working))).toEqual([
      ['pinned', ids(pinnedStarted, pinnedIdle)],
      ['rest', ids(started, withSession, ticket, onCallQuestion, issue)],
    ]);
  });

  it('runs after a focus orders its group, and leaves a group with no green dot as it was', () => {
    const groups = focusGroups([ticket, sprintTicket, started, alert], ['features', 'on-call']);

    expect(shape(finishWhatYouStarted(groups, working))).toEqual([
      ['features', ids(started, sprintTicket, ticket)],
      ['on-call', ids(alert)],
    ]);
  });
});
