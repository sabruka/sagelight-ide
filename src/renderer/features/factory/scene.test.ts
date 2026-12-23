import { describe, expect, it } from 'vitest';
import type { AgentState, IntakeEntry, IsoDate, ItemId, OpenSessions, WorkspaceSpace } from '@shared/domain';
import { testEntry } from '../intake/test-entries';
import { FACTORY_STEPS } from '@shared/factory';
import { factoryScene, type FactoryScene } from './scene';

const AT = '2026-12-21T09:00:00.000Z' as IsoDate;

const ticket = (key: string, status: string, metadata: IntakeEntry['item']['metadata'] = {}) =>
  testEntry('jira', key, { metadata: { status, assignment: 'assigned', ...metadata } });

/** The owner's own open PR, waiting on reviewers, unless the metadata says otherwise. */
const pr = (id: string, metadata: IntakeEntry['item']['metadata'] = {}) =>
  testEntry('github-pr', id, {
    metadata: {
      role: 'author',
      draft: false,
      approvals: 0,
      reviewDecision: 'review-required',
      branch: '',
      ...metadata,
    },
  });

const space = (itemId: string, agent: AgentState): WorkspaceSpace => ({
  id: `space ${itemId}`,
  name: itemId,
  folder: '/Users/me/git/web',
  agent,
  resumable: true,
  tabs: [],
  itemId: itemId as ItemId,
});

const sceneOf = (
  entries: readonly IntakeEntry[],
  { spaces = [], sessions = {} }: { spaces?: WorkspaceSpace[]; sessions?: OpenSessions } = {},
) => factoryScene({ entries, spaces, sessions });

/** Each task as `step key worker`, steps left to right. */
const shown = (scene: FactoryScene) =>
  FACTORY_STEPS.flatMap((step) => scene[step].map((task) => `${step} ${task.key} ${task.worker ?? 'package'}`));

describe('factoryScene', () => {
  it("puts each ticket at the step its status names, and leaves Won't Do and Icebox out", () => {
    const scene = sceneOf([
      ticket('PLAT-1', 'Backlog'),
      ticket('PLAT-2', 'Selected for Development'),
      ticket('PLAT-3', 'In Progress'),
      ticket('PLAT-4', 'In QA'),
      ticket('PLAT-5', 'In Review'),
      ticket('PLAT-6', 'Done'),
      ticket('PLAT-7', "Won't Do"),
      ticket('PLAT-8', 'Icebox'),
    ]);

    expect(shown(scene)).toEqual([
      'awaiting PLAT-1 package',
      'awaiting PLAT-2 package',
      'development PLAT-3 idle',
      'review PLAT-5 idle',
      'qa PLAT-4 idle',
      'shipped PLAT-6 package',
    ]);
  });

  it('reads a translated status, and one Sagelight has no meaning for by its Jira category', () => {
    const scene = sceneOf([
      ticket('PLAT-1', 'Code Review'),
      ticket('PLAT-2', 'Refined', { statusCategory: 'to-do' }),
      ticket('PLAT-3', 'Blocked', { statusCategory: 'in-progress' }),
    ]);

    expect(shown(scene)).toEqual(['awaiting PLAT-2 package', 'development PLAT-3 idle', 'review PLAT-1 idle']);
  });

  it('gathers a ticket and the PRs naming its key into one task, named and placed by the ticket', () => {
    const scene = sceneOf([
      pr('acme/web#7', { branch: 'plat-1-retry' }),
      ticket('PLAT-1', 'In Progress'),
      pr('acme/api#3', { branch: 'PLAT-1/api' }),
    ]);

    expect(shown(scene)).toEqual(['development PLAT-1 idle']);
    expect(scene.development[0]!.title).toBe('jira PLAT-1');
    // Each member keeps its own actions: the ticket first, then its PRs in Intake's order.
    expect(scene.development[0]!.members.map((member) => member.item.id)).toEqual([
      'jira:PLAT-1',
      'github-pr:acme/web#7',
      'github-pr:acme/api#3',
    ]);
  });

  it("says where each task stands: the ticket's Jira status, a lone PR's state on GitHub, nothing for Slack", () => {
    const added = { ...testEntry('slack', 'C1-1'), addedAt: AT };
    const scene = sceneOf([
      ticket('PLAT-1', 'Code Review'),
      pr('acme/web#2', { branch: 'PLAT-1' }),
      pr('acme/web#3', { draft: true }),
      pr('acme/web#4'),
      pr('acme/web#5', { approvals: 1, reviewDecision: 'approved' }),
      pr('acme/web#6', { reviewDecision: 'changes-requested' }),
      pr('acme/web#7', { role: 'review-requested' }),
      added,
    ]);

    const status = (key: string) =>
      Object.values(scene)
        .flat()
        .find((task) => task.key === key)!.status;
    expect(status('PLAT-1')).toBe('Code Review');
    expect(status('acme/web#3')).toBe('Draft PR');
    expect(status('acme/web#4')).toBe('Waiting on review');
    expect(status('acme/web#5')).toBe('Approved');
    expect(status('acme/web#6')).toBe('Changes requested');
    expect(status('acme/web#7')).toBe('Review requested');
    expect(status('slack:C1-1')).toBeNull();
  });

  it('makes a PR naming no ticket its own task: In Review, or In Development while it is a draft', () => {
    const scene = sceneOf([
      ticket('PLAT-1', 'Done'),
      pr('acme/web#7', { reviewDecision: 'approved', approvals: 1 }),
      pr('acme/web#8', { draft: true }),
      pr('acme/web#9', { role: 'review-requested' }),
      pr('acme/web#10', { branch: 'PLAT-99-new-thing', approvals: 1, reviewDecision: 'approved' }),
    ]);

    expect(shown(scene)).toEqual([
      'development acme/web#8 idle',
      'review acme/web#7 idle',
      'review acme/web#9 idle',
      'review PLAT-99 idle',
      'shipped PLAT-1 package',
    ]);
    expect(scene.review.find((task) => task.key === 'PLAT-99')!.title).toBe('github-pr acme/web#10');
  });

  it('waits on someone else for a ticket another holds, or a task whose only work is PRs waiting on reviewers, not on the owner’s answers', () => {
    const scene = sceneOf([
      ticket('PLAT-1', 'In QA', { assignedTo: 'Dana Reyes' }),
      ticket('PLAT-2', 'In Review'),
      pr('acme/web#2', { branch: 'PLAT-2' }),
      pr('acme/web#3'),
      pr('acme/web#4', { approvals: 1, reviewDecision: 'approved' }),
      pr('acme/web#5', { reviewDecision: 'changes-requested' }),
      ticket('PLAT-6', 'In Progress'),
      pr('acme/web#6', { branch: 'PLAT-6' }),
      pr('acme/web#7', { unanswered: 1, unansweredFrom: 'coderabbitai' }),
    ]);

    expect(shown(scene)).toEqual([
      'development PLAT-6 idle',
      'review PLAT-2 waiting-on-others',
      'review acme/web#3 waiting-on-others',
      'review acme/web#4 idle',
      'review acme/web#5 idle',
      'review acme/web#7 idle',
      'qa PLAT-1 waiting-on-others',
    ]);
  });

  it("carries while a Workspace agent works on any of the task's items, and plays while one is open but not working", () => {
    const entries = [
      ticket('PLAT-1', 'In Progress'),
      ticket('PLAT-2', 'In Review'),
      pr('acme/web#2', { branch: 'PLAT-2' }),
      ticket('PLAT-3', 'In QA', { assignedTo: 'Dana Reyes' }),
      ticket('PLAT-4', 'Backlog'),
      ticket('PLAT-5', 'In Progress'),
    ];
    const scene = sceneOf(entries, {
      spaces: [
        space('jira:PLAT-1', 'working'),
        space('github-pr:acme/web#2', 'working'),
        space('jira:PLAT-3', 'waiting'),
        space('jira:PLAT-4', 'done'),
        space('jira:PLAT-5', 'idle'),
      ],
    });

    expect(shown(scene)).toEqual([
      'awaiting PLAT-4 playing',
      'development PLAT-1 carrying',
      'development PLAT-5 playing',
      'review PLAT-2 carrying',
      'qa PLAT-3 playing',
    ]);
  });

  it('plays for a session iTerm or Herdr says is open, but not for a Space whose Claude ended', () => {
    const scene = sceneOf([ticket('PLAT-1', 'In Progress'), ticket('PLAT-2', 'In Progress')], {
      spaces: [space('jira:PLAT-2', 'ended')],
      sessions: { ['jira:PLAT-1' as ItemId]: ['pick-up'], ['jira:PLAT-2' as ItemId]: ['pick-up'] },
    });

    expect(shown(scene)).toEqual(['development PLAT-1 playing', 'development PLAT-2 idle']);
  });

  it('keeps a shipped task a package, even with an agent on it', () => {
    const scene = sceneOf([ticket('PLAT-1', 'Done')], { spaces: [space('jira:PLAT-1', 'working')] });

    expect(shown(scene)).toEqual(['shipped PLAT-1 package']);
  });

  it('works a Slack message the owner added, pinned or opened a session on; any other waits as a package', () => {
    const added = { ...testEntry('slack', 'C1-1'), addedAt: AT };
    const pinned = { ...testEntry('slack', 'C1-2'), pin: { pinned: true, at: AT } };
    const opened = testEntry('slack', 'C1-3');
    const other = testEntry('slack', 'C1-4');
    const scene = sceneOf([added, pinned, opened, other], { sessions: { ['slack:C1-3' as ItemId]: ['pick-up'] } });

    expect(shown(scene)).toEqual([
      'awaiting slack:C1-4 package',
      'development slack:C1-1 idle',
      'development slack:C1-2 idle',
      'development slack:C1-3 playing',
    ]);
    expect(scene.development[0]!.title).toBe('slack C1-1');
  });

  it('leaves out alerts, GitHub issues, and every item the owner parked or snoozed', () => {
    const scene = sceneOf([
      testEntry('alert', 'dd-1'),
      testEntry('github-issue', 'acme/web#1'),
      testEntry('jira', 'PLAT-1', {
        metadata: { status: 'In Progress' },
        visibility: { state: 'parked', at: AT, reason: null, fingerprint: 'x' },
      }),
      testEntry('github-pr', 'acme/web#2', {
        metadata: { role: 'author' },
        visibility: { state: 'snoozed', at: AT, until: AT },
      }),
      ticket('PLAT-3', 'In Progress'),
    ]);

    expect(shown(scene)).toEqual(['development PLAT-3 idle']);
  });

  describe('crews', () => {
    const keys = Array.from({ length: 30 }, (_, index) => `PLAT-${index + 1}`);
    /** Each key's ticket In Progress with `agents` Workspace agents working on it, and the crew it gets. */
    const crews = (agents: number) => {
      const scene = sceneOf(
        keys.map((key) => ticket(key, 'In Progress')),
        { spaces: keys.flatMap((key) => Array.from({ length: agents }, () => space(`jira:${key}`, 'working'))) },
      );
      return scene.development.map((task) => task.crew);
    };

    it('gives a carrying task a crew of 1 to 3 picked from its key, the same on every refresh', () => {
      const picked = crews(1);

      expect(new Set(picked)).toEqual(new Set([1, 2, 3]));
      expect(crews(1)).toEqual(picked);
    });

    it('raises a crew to one pet for each agent working on the task, up to three', () => {
      const picked = crews(1);
      const two = crews(2);

      expect(two).toEqual(picked.map((crew) => Math.max(crew, 2)));
      expect(two).not.toEqual(picked);
      expect(new Set(crews(3))).toEqual(new Set([3]));
      expect(new Set(crews(5))).toEqual(new Set([3]));
    });

    it('pairs two pets on a task a session is open on, sets one by an idle or waiting task, and none on a package', () => {
      const scene = sceneOf(
        [
          ticket('PLAT-1', 'In Progress'),
          ticket('PLAT-2', 'In Progress'),
          ticket('PLAT-3', 'In QA', { assignedTo: 'Dana Reyes' }),
          ticket('PLAT-4', 'Backlog'),
          ticket('PLAT-5', 'Done'),
        ],
        { spaces: [space('jira:PLAT-1', 'waiting')] },
      );

      expect(FACTORY_STEPS.flatMap((step) => scene[step].map((task) => `${task.key} ${task.crew}`))).toEqual([
        'PLAT-4 0',
        'PLAT-1 2',
        'PLAT-2 1',
        'PLAT-3 1',
        'PLAT-5 0',
      ]);
    });
  });

  describe('objects', () => {
    const STATUSES = ['Backlog', 'In Progress', 'In Review', 'In QA', 'Done'];
    /** What a ticket of `type` works on at each status, in the order of the flow. */
    const looks = (type: string) =>
      STATUSES.map((status) => {
        const scene = sceneOf([ticket('PLAT-1', status, { issueType: type })]);
        return FACTORY_STEPS.flatMap((step) => scene[step].map((task) => `${step} ${task.object}`))[0];
      });

    it('builds a task from materials into a box in In Review and a shiny box from In QA on', () => {
      expect(looks('Story')).toEqual([
        'awaiting materials',
        'development materials',
        'review box',
        'qa shiny-box',
        'shipped shiny-box',
      ]);
      expect(looks('Sub-task')).toEqual(looks('Story'));
    });

    it('heals a bug from a sick face, through a resting one in In Review, to a happy one from In QA on', () => {
      expect(looks('Bug')).toEqual([
        'awaiting sick',
        'development sick',
        'review resting',
        'qa happy',
        'shipped happy',
      ]);
      expect(looks('bug')).toEqual(looks('Bug'));
      expect(looks('Production Defect')).toEqual(looks('Bug'));
    });

    it('keeps a package for work whose kind it cannot tell: no issue type, a PR alone, a Slack message', () => {
      const scene = sceneOf([
        ticket('PLAT-1', 'In Progress'),
        pr('acme/web#2', { branch: 'PLAT-9' }),
        { ...testEntry('slack', 'C1-1'), addedAt: AT },
        ticket('PLAT-3', 'In Progress', { issueType: 'Bug' }),
        pr('acme/web#4', { branch: 'PLAT-3', draft: true }),
      ]);

      expect(FACTORY_STEPS.flatMap((step) => scene[step].map((task) => `${task.key} ${task.object}`))).toEqual([
        'PLAT-1 package',
        'slack:C1-1 package',
        'PLAT-3 sick',
        'PLAT-9 package',
      ]);
    });

    it("gives a carrying crew the next area's look to carry: a box out of In Development, a shiny box out of In Review", () => {
      const entries = [
        ticket('PLAT-1', 'Backlog', { issueType: 'Story' }),
        ticket('PLAT-2', 'In Progress', { issueType: 'Story' }),
        ticket('PLAT-3', 'In Review', { issueType: 'Story' }),
        ticket('PLAT-4', 'In QA', { issueType: 'Bug' }),
        ticket('PLAT-5', 'In Progress', { issueType: 'Bug' }),
        ticket('PLAT-6', 'In Progress'),
      ];
      const spaces = ['PLAT-1', 'PLAT-2', 'PLAT-3', 'PLAT-4', 'PLAT-6'].map((key) => space(`jira:${key}`, 'working'));
      const scene = sceneOf(entries, { spaces });

      expect(FACTORY_STEPS.flatMap((step) => scene[step].map((task) => `${task.key} ${task.carried}`))).toEqual([
        'PLAT-1 materials',
        'PLAT-2 box',
        'PLAT-5 null',
        'PLAT-6 package',
        'PLAT-3 shiny-box',
        'PLAT-4 happy',
      ]);
    });
  });

  it('gives each task a hue from its key, the same every time', () => {
    const first = sceneOf([ticket('PLAT-1', 'In Progress'), ticket('PLAT-2', 'In Progress')]).development;
    const again = sceneOf([ticket('PLAT-2', 'In Progress'), ticket('PLAT-1', 'Done')]);

    const [one, two] = first;
    expect(one!.hue).toBeGreaterThanOrEqual(0);
    expect(one!.hue).toBeLessThan(360);
    expect(again.shipped[0]!.hue).toBe(one!.hue);
    expect(again.development[0]!.hue).toBe(two!.hue);
    expect(two!.hue).not.toBe(one!.hue);
  });
});
