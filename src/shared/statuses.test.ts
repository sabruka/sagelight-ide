import { describe, expect, it } from 'vitest';
import type { IntakeItem } from './domain';
import {
  DEFAULT_STATUS_TRANSLATIONS,
  flowNeighbours,
  ideStatusOf,
  isStepOnly,
  matchStatus,
  statusNames,
  statusRank,
} from './statuses';

const translations = { ...DEFAULT_STATUS_TRANSLATIONS, 'in-progress': ['Doing', 'in progress'] };
const ticket = (metadata: IntakeItem['metadata']) => ({ kind: 'jira', metadata }) as IntakeItem;

describe('matchStatus', () => {
  it("matches Sagelight's own name and each translation, ignoring case and spacing", () => {
    expect(matchStatus('In Progress', translations)).toBe('in-progress');
    expect(matchStatus('  doing ', translations)).toBe('in-progress');
    expect(matchStatus('Code  Review', translations)).toBe('in-review');
    expect(matchStatus("won't do", translations)).toBe('wont-do');
    expect(matchStatus('Blocked', translations)).toBeNull();
    expect(matchStatus('  ', translations)).toBeNull();
  });
});

describe('statusNames', () => {
  it("lists Sagelight's own name first, without repeating it", () => {
    expect(statusNames('in-progress', translations)).toEqual(['In Progress', 'Doing']);
  });
});

describe('statusRank', () => {
  it("ranks Sagelight's own name first, then the translations in order, ignoring case and spacing", () => {
    expect(statusRank('done', 'done', DEFAULT_STATUS_TRANSLATIONS)).toBe(0);
    expect(statusRank('Closed', 'done', DEFAULT_STATUS_TRANSLATIONS)).toBe(1);
    expect(statusRank(' cancelled ', 'done', DEFAULT_STATUS_TRANSLATIONS)).toBe(3);
    expect(statusRank('In QA', 'done', DEFAULT_STATUS_TRANSLATIONS)).toBe(-1);
  });
});

describe('ideStatusOf', () => {
  it('reads the status main joined on, else the name with the default translations', () => {
    expect(ideStatusOf(ticket({ status: 'Doing', ideStatus: 'in-progress' }))).toBe('in-progress');
    expect(ideStatusOf(ticket({ status: 'In QA', ideStatus: null }))).toBeNull();
    expect(ideStatusOf(ticket({ status: 'QA' }))).toBe('in-qa');
    expect(ideStatusOf(ticket({}))).toBeNull();
  });
});

describe('Backlog and Selected for Development', () => {
  it('reads To Do and its old names as Backlog, and Ready for Dev as Selected for Development', () => {
    for (const name of ['Backlog', 'To Do', 'Open', 'New', 'Todo', 'Awaiting Triage']) {
      expect(matchStatus(name, DEFAULT_STATUS_TRANSLATIONS)).toBe('to-do');
    }
    for (const name of ['Selected for Development', 'Ready for Dev', 'Ready']) {
      expect(matchStatus(name, DEFAULT_STATUS_TRANSLATIONS)).toBe('selected');
    }
    expect(matchStatus('In Development', DEFAULT_STATUS_TRANSLATIONS)).toBe('in-progress');
  });
});

describe('flowNeighbours', () => {
  it('gives the step after and the step before along Backlog → … → Done', () => {
    expect(flowNeighbours('to-do')).toEqual({ next: 'selected', previous: null });
    expect(flowNeighbours('selected')).toEqual({ next: 'in-progress', previous: 'to-do' });
    expect(flowNeighbours('in-progress')).toEqual({ next: 'in-review', previous: 'selected' });
    expect(flowNeighbours('in-qa')).toEqual({ next: 'done', previous: 'in-review' });
    expect(flowNeighbours('done')).toEqual({ next: null, previous: 'in-qa' });
  });

  it("gives nothing off the flow: Won't Do, Icebox, or a status Sagelight does not know", () => {
    for (const status of ['wont-do', 'icebox', null] as const) {
      expect(flowNeighbours(status)).toEqual({ next: null, previous: null });
    }
  });
});

describe('isStepOnly', () => {
  it("is false for Move Ticket's own moves, true for every other step", () => {
    expect(isStepOnly('in-progress', 'in-review')).toBe(false);
    expect(isStepOnly('in-review', 'in-qa')).toBe(false);
    expect(isStepOnly('in-qa', 'done')).toBe(false);
    expect(isStepOnly('to-do', 'selected')).toBe(true);
    expect(isStepOnly('selected', 'in-progress')).toBe(true);
    expect(isStepOnly('in-review', 'in-progress')).toBe(true);
    expect(isStepOnly('done', 'in-qa')).toBe(true);
  });
});
