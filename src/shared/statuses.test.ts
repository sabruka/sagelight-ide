import { describe, expect, it } from 'vitest';
import type { IntakeItem } from './domain';
import { DEFAULT_STATUS_TRANSLATIONS, ideStatusOf, matchStatus, statusNames, statusRank } from './statuses';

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
