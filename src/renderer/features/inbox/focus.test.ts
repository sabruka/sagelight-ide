import { describe, expect, it } from 'vitest';
import type { FocusId, InboxEntry, IsoDate } from '@shared/domain';
import { focusCount, focusGroups, showsGroupHeaders, type FocusGroup } from './focus';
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
const ids = (...list: InboxEntry[]) => list.map((entry) => entry.item.externalId);
const grouped = (selected: FocusId[]) => shape(focusGroups(entries, selected));

describe('focusGroups', () => {
  it('with no focus, puts only the owner’s open PRs first, oldest first, and leaves drafts with the rest', () => {
    expect(grouped([])).toEqual([
      ['own-prs', ids(olderPr, newerPr)],
      ['rest', ids(ticket, onCallQuestion, review, sprintTicket, dm, alert, draftPr, issue)],
    ]);
  });

  it('Features pulls up Jira work and GitHub issues, sprint work first', () => {
    expect(grouped(['features'])).toEqual([
      ['features', ids(sprintTicket, ticket, issue)],
      ['own-prs', ids(olderPr, newerPr)],
      ['rest', ids(onCallQuestion, review, dm, alert, draftPr)],
    ]);
  });

  it('Support pulls up the PRs waiting on the owner’s review', () => {
    expect(grouped(['support'])).toEqual([
      ['support', ids(review)],
      ['own-prs', ids(olderPr, newerPr)],
      ['rest', ids(ticket, onCallQuestion, sprintTicket, dm, alert, draftPr, issue)],
    ]);
  });

  it('On-Call pulls up on-call channel questions and alerts, not other Slack messages', () => {
    expect(grouped(['on-call'])).toEqual([
      ['on-call', ids(onCallQuestion, alert)],
      ['own-prs', ids(olderPr, newerPr)],
      ['rest', ids(ticket, review, sprintTicket, dm, draftPr, issue)],
    ]);
  });

  it('with every focus, orders the groups Features, Support, On-Call however they were selected', () => {
    const expected = [
      ['features', ids(sprintTicket, ticket, issue)],
      ['support', ids(review)],
      ['on-call', ids(onCallQuestion, alert)],
      ['own-prs', ids(olderPr, newerPr)],
      ['rest', ids(dm, draftPr)],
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

  it('lists an open PR without a creation time after the dated ones', () => {
    const undated = testEntry('github-pr', 'acme/web#9', { metadata: { role: 'author', draft: false } });

    expect(shape(focusGroups([undated, newerPr, olderPr], []))).toEqual([['own-prs', ids(olderPr, newerPr, undated)]]);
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
      ['own-prs', ids(olderPr, newerPr)],
      ['rest', ids(draftPr)],
    ]);
    expect(shape(focusGroups(visible({ hidden: true }), ['features']))).toEqual([['features', ids(hiddenSprint)]]);
  });
});

describe('showsGroupHeaders', () => {
  it('is false when nothing is pulled up: no focus and no open PRs of the owner’s', () => {
    expect(showsGroupHeaders(focusGroups([ticket, dm], []))).toBe(false);
    expect(showsGroupHeaders(focusGroups([], ['features']))).toBe(false);
  });

  it('is true once a focus or the owner’s open PRs pull something up', () => {
    expect(showsGroupHeaders(focusGroups([ticket, dm], ['features']))).toBe(true);
    expect(showsGroupHeaders(focusGroups([dm, olderPr], []))).toBe(true);
  });
});

describe('focusCount', () => {
  it('counts what each focus would pull up, whether or not it is selected', () => {
    expect([focusCount(entries, 'features'), focusCount(entries, 'support'), focusCount(entries, 'on-call')]).toEqual([
      3, 1, 2,
    ]);
  });
});
