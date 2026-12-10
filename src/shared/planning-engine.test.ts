import { describe, expect, it } from 'vitest';
import type { IsoDate } from './domain';
import type { EpicFacts, EpicTicket, PlanProject, PlanState, PrdFacts, RfcFacts } from './planning';
import { applyDetection, applyEdit, matchesWord, newProject, PlanEditError, wouldCycle } from './planning-engine';

const T0 = '2026-12-01T09:00:00.000Z' as IsoDate;
const T1 = '2026-12-02T09:00:00.000Z' as IsoDate;
const T2 = '2026-12-03T09:00:00.000Z' as IsoDate;
const DOC = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit';
const PAGE = 'https://acme.atlassian.net/wiki/spaces/ENG/pages/123/RFC';

const project = (over: Partial<Pick<PlanProject, 'epicKey' | 'links'>> = {}): PlanProject =>
  newProject({
    id: 'p1',
    title: 'Checkout',
    epicKey: over.epicKey ?? null,
    links: over.links ?? { prd: null, rfc: null, design: [] },
    now: T0,
  });

const prd = (status: string | null): PrdFacts => ({
  title: 'Checkout',
  status,
  epicKey: null,
  jiraProject: null,
  rfcLinks: [],
  designLinks: [],
});
const rfc = (status: string | null): RfcFacts => ({ title: 'RFC', status, links: [] });
const ticket = (over: Partial<EpicTicket> = {}): EpicTicket => ({
  key: 'GG-2',
  summary: 'Build it',
  status: 'To Do',
  category: 'new',
  labels: [],
  ...over,
});
const epic = (over: Partial<EpicFacts> = {}): EpicFacts => ({
  key: 'GG-1',
  summary: 'Checkout',
  status: 'To Do',
  category: 'new',
  flagged: false,
  links: [],
  children: [],
  ...over,
});

const states = (p: PlanProject): Record<string, PlanState> =>
  Object.fromEntries(Object.entries(p.status).map(([id, s]) => [id, s.state]));

/** A project with these reads, detected at `at`. */
function withReads(p: PlanProject, reads: Partial<PlanProject['reads']>, at: IsoDate = T1): PlanProject {
  return applyDetection({ ...p, reads: { ...p.reads, ...reads } }, at);
}

describe('newProject', () => {
  it('lays out the default flow: 8 nodes, Feature Pitch Completed, PRD Blocked with no link', () => {
    const p = project();
    expect(p.nodes.map((n) => n.id)).toEqual(['pitch', 'prd', 'design', 'rfc', 'dev', 'qa', 'release', 'maint']);
    expect(p.edges).toHaveLength(8);
    expect(states(p)).toEqual({
      pitch: 'completed',
      prd: 'blocked',
      design: 'not-started',
      rfc: 'not-started',
      dev: 'not-started',
      qa: 'not-started',
      release: 'not-started',
      maint: 'not-started',
    });
    expect(p.status['pitch']?.since).toBe(T0);
    expect(p.nodes.find((n) => n.id === 'prd')?.words['approved']).toContain('signed off');
  });
});

describe('matchesWord', () => {
  it('matches whole words, ignoring case', () => {
    expect(matchesWord('Signed Off by PM', ['signed off'])).toBe(true);
    expect(matchesWord('Incomplete', ['complete'])).toBe(false);
    expect(matchesWord('[QA] check', ['[qa]'])).toBe(true);
  });

  it('does not match a word a negation comes just before', () => {
    expect(matchesWord('Not final', ['final'])).toBe(false);
    expect(matchesWord('Draft (not complete)', ['complete'])).toBe(false);
    expect(matchesWord('Not yet approved', ['approved'])).toBe(false);
    expect(matchesWord('Pending sign off', ['sign off'])).toBe(false);
    expect(matchesWord('Awaiting approved budget', ['approved'])).toBe(false);
    expect(matchesWord('No longer blocked', ['blocked'])).toBe(false);
    expect(matchesWord('Approved, not blocked', ['approved'])).toBe(true);
    expect(matchesWord('Not blocked, approved', ['approved'])).toBe(true);
    expect(matchesWord('Not final, final as of today', ['final'])).toBe(true);
  });
});

describe('prd-status', () => {
  const linked = () => project({ links: { prd: DOC, rfc: null, design: [] } });

  it('is Blocked with no link and keeps its state until the PRD is read', () => {
    expect(states(project()).prd).toBe('blocked');
    const p = linked();
    expect(p.status['prd']).toMatchObject({ state: 'not-started', detected: null, why: 'Not read yet.' });
  });

  it('reads the status: none, approved, blocked, anything else', () => {
    const at = (status: string | null) =>
      states(withReads(linked(), { prd: { status: 'ok', at: T1, value: prd(status) } })).prd;
    expect(at(null)).toBe('not-started');
    expect(at('Approved')).toBe('completed');
    expect(at('Signed off')).toBe('completed');
    expect(at('On hold')).toBe('blocked');
    expect(at('Draft')).toBe('in-progress');
    expect(at('Final')).toBe('completed');
  });

  it('reads a negated approval as a status still in progress', () => {
    const read = (status: string) =>
      withReads(linked(), { prd: { status: 'ok', at: T1, value: prd(status) } }).status['prd'];
    expect(read('Not final')?.state).toBe('in-progress');
    expect(read('Draft (not complete)')?.state).toBe('in-progress');
  });

  it('reads an unfilled template, words of two states, as no status', () => {
    const read = (status: string) =>
      withReads(linked(), { prd: { status: 'ok', at: T1, value: prd(status) } }).status['prd'];
    const template = read('Draft / In review / Approved');
    expect(template?.state).toBe('not-started');
    expect(template?.why).toMatch(/unfilled/);
    expect(read('Approved / Blocked')?.state).toBe('not-started');
  });

  it('knows a template in a file saved before the PRD had draft words', () => {
    const p = linked();
    const old = {
      ...p,
      nodes: p.nodes.map((n) =>
        n.id === 'prd' ? { ...n, words: { approved: ['approved'], blocked: ['blocked'] } } : n,
      ),
    };
    const read = withReads(old, { prd: { status: 'ok', at: T1, value: prd('Draft / Approved') } });
    expect(read.status['prd']?.state).toBe('not-started');
  });

  it('keeps the last detection when a read fails, and says why', () => {
    const read = withReads(linked(), { prd: { status: 'ok', at: T1, value: prd('Approved') } });
    const failed = withReads(read, { prd: { status: 'error', at: T2, message: 'Drive said no' } }, T2);
    expect(failed.status['prd']).toMatchObject({ state: 'completed', since: T1 });
    expect(failed.status['prd']?.why).toContain('Drive said no');
  });
});

describe('link-present', () => {
  it('is In Progress with a design link, else Not Started', () => {
    expect(states(project()).design).toBe('not-started');
    expect(states(project({ links: { prd: null, rfc: null, design: ['https://figma.com/f'] } })).design).toBe(
      'in-progress',
    );
  });
});

describe('rfc-status', () => {
  it('reads the page status: no link, approved, blocked, draft, other, none', () => {
    expect(states(project()).rfc).toBe('not-started');
    const at = (status: string | null) =>
      states(
        withReads(project({ links: { prd: null, rfc: PAGE, design: [] } }), {
          rfc: { status: 'ok', at: T1, value: rfc(status) },
        }),
      ).rfc;
    expect(at('Approved')).toBe('completed');
    expect(at('Paused')).toBe('blocked');
    expect(at('WIP')).toBe('in-progress');
    expect(at('Under discussion')).toBe('in-progress');
    expect(at(null)).toBe('in-progress');
    expect(at('Not approved')).toBe('in-progress');
  });

  it('reads an unfilled template as no status: written, not approved', () => {
    const p = withReads(project({ links: { prd: null, rfc: PAGE, design: [] } }), {
      rfc: { status: 'ok', at: T1, value: rfc('Draft / In review / Approved') },
    });
    expect(p.status['rfc']?.state).toBe('in-progress');
    expect(p.status['rfc']?.why).toMatch(/unfilled/);
  });
});

describe('epic-status (Development)', () => {
  const at = (facts: Partial<EpicFacts>) =>
    states(withReads(project({ epicKey: 'GG-1' }), { epic: { status: 'ok', at: T1, value: epic(facts) } })).dev;

  it('follows the epic: To Do, In Progress, Done, flagged; no epic is Not Started', () => {
    expect(states(project()).dev).toBe('not-started');
    expect(at({ status: 'To Do', category: 'new' })).toBe('not-started');
    expect(at({ status: 'In Progress', category: 'indeterminate' })).toBe('in-progress');
    expect(at({ status: 'In Review', category: null })).toBe('in-progress');
    expect(at({ status: 'Done', category: 'done' })).toBe('completed');
    expect(at({ status: 'Closed', category: null })).toBe('completed');
    expect(at({ status: 'In Progress', category: 'indeterminate', flagged: true })).toBe('blocked');
  });
});

describe('qa-tickets (Testing / QA)', () => {
  const at = (children: EpicTicket[]) =>
    states(withReads(project({ epicKey: 'GG-1' }), { epic: { status: 'ok', at: T1, value: epic({ children }) } })).qa;

  it('is Blocked when the epic has no QA ticket, Not Started with no epic', () => {
    expect(states(project()).qa).toBe('not-started');
    expect(at([ticket()])).toBe('blocked');
  });

  it('counts labelled and prefixed tickets only', () => {
    expect(at([ticket({ labels: ['qa'] })])).toBe('not-started');
    expect(at([ticket({ summary: '[QA] Checkout', category: 'indeterminate', status: 'In Progress' })])).toBe(
      'in-progress',
    );
    expect(at([ticket({ summary: 'QA: Checkout', status: 'Done', category: 'done' })])).toBe('completed');
  });

  it('a dev ticket in a QA status is not a QA ticket, before or after it is done', () => {
    expect(at([ticket({ status: 'In QA', category: 'indeterminate' })])).toBe('blocked');
    expect(at([ticket({ status: 'Done', category: 'done' })])).toBe('blocked');
  });

  it('a QA status tells that a QA ticket has started', () => {
    expect(at([ticket({ labels: ['QA'], status: 'Ready for QA', category: 'new' })])).toBe('in-progress');
    expect(at([ticket({ labels: ['QA'], status: 'Backlog', category: 'new' })])).toBe('not-started');
  });

  it('follows edited match words', () => {
    let p = project({ epicKey: 'GG-1' });
    p = withReads(p, {
      epic: { status: 'ok', at: T1, value: epic({ children: [ticket({ summary: 'Test: checkout' })] }) },
    });
    expect(states(p).qa).toBe('blocked');
    p = applyEdit(p, { type: 'set-words', nodeId: 'qa', key: 'prefixes', words: ['Test:'] }, T2);
    expect(states(p).qa).toBe('not-started');
  });

  it('is Completed only when every QA ticket is done', () => {
    expect(
      at([
        ticket({ key: 'GG-3', labels: ['QA'], status: 'Done', category: 'done' }),
        ticket({ key: 'GG-4', labels: ['QA'], status: 'To Do', category: 'new' }),
      ]),
    ).toBe('in-progress');
    expect(at([ticket({ key: 'GG-4', labels: ['QA'], status: 'To Do', category: 'new' })])).toBe('not-started');
    expect(
      at([
        ticket({ key: 'GG-3', labels: ['QA'], status: 'Done', category: 'done' }),
        ticket({ key: 'GG-4', labels: ['QA'], status: 'In Progress', category: 'indeterminate' }),
      ]),
    ).toBe('in-progress');
  });
});

describe('epic-released and after-node', () => {
  it('Release completes on Done or a release status; Maintenance starts once Release completes', () => {
    const at = (facts: Partial<EpicFacts>) =>
      states(withReads(project({ epicKey: 'GG-1' }), { epic: { status: 'ok', at: T1, value: epic(facts) } }));
    expect(at({ status: 'In Progress', category: 'indeterminate' })).toMatchObject({
      release: 'not-started',
      maint: 'not-started',
    });
    expect(at({ status: 'Deployed', category: 'indeterminate' })).toMatchObject({
      release: 'completed',
      maint: 'in-progress',
    });
    expect(at({ status: 'Done', category: 'done' })).toMatchObject({ release: 'completed', maint: 'in-progress' });
  });

  it('follows a hand-set state of the node it follows', () => {
    const p = applyEdit(project(), { type: 'set-state', nodeId: 'release', state: 'completed' }, T1);
    expect(states(p).maint).toBe('in-progress');
  });
});

describe('hand-set states and dates', () => {
  it('a hand-set state beats detection until Back to detected', () => {
    const set = applyEdit(project(), { type: 'set-state', nodeId: 'prd', state: 'in-progress' }, T1);
    expect(set.status['prd']).toMatchObject({
      state: 'in-progress',
      manual: 'in-progress',
      detected: 'blocked',
      since: T1,
    });
    const refreshed = applyDetection(set, T2);
    expect(refreshed.status['prd']).toMatchObject({ state: 'in-progress', since: T1 });
    const back = applyEdit(refreshed, { type: 'set-state', nodeId: 'prd', state: null }, T2);
    expect(back.status['prd']).toMatchObject({ state: 'blocked', manual: null, since: T2 });
  });

  it('keeps the date a node entered its state while a refresh finds the same state', () => {
    const p = project({ links: { prd: DOC, rfc: null, design: [] } });
    const first = withReads(p, { prd: { status: 'ok', at: T1, value: prd('Draft') } }, T1);
    const again = withReads(first, { prd: { status: 'ok', at: T2, value: prd('In review') } }, T2);
    expect(again.status['prd']).toMatchObject({ state: 'in-progress', since: T1 });
    const done = withReads(again, { prd: { status: 'ok', at: T2, value: prd('Approved') } }, T2);
    expect(done.status['prd']).toMatchObject({ state: 'completed', since: T2 });
  });

  it('Feature Pitch can go back, and Back to detected returns it to Completed', () => {
    const back = applyEdit(project(), { type: 'set-state', nodeId: 'pitch', state: 'in-progress' }, T1);
    expect(states(back).pitch).toBe('in-progress');
    expect(states(applyEdit(back, { type: 'set-state', nodeId: 'pitch', state: null }, T2)).pitch).toBe('completed');
  });

  it('Not Needed is only ever set by hand', () => {
    const p = applyEdit(project(), { type: 'set-state', nodeId: 'design', state: 'not-needed' }, T1);
    expect(p.status['design']).toMatchObject({ state: 'not-needed', detected: 'not-started' });
  });
});

describe('the flow editor', () => {
  it('adds, renames and deletes a node, taking its arrows and references with it', () => {
    let p = applyEdit(project(), { type: 'add-node', label: 'Security review', x: 600, y: 400 }, T1);
    const added = p.nodes.at(-1)!;
    expect(added).toMatchObject({ label: 'Security review', detector: 'manual', initial: 'not-started' });
    expect(p.status[added.id]).toMatchObject({ state: 'not-started', since: T1 });
    p = applyEdit(p, { type: 'rename-node', nodeId: added.id, label: 'Sec review' }, T1);
    expect(p.nodes.at(-1)?.label).toBe('Sec review');
    p = applyEdit(p, { type: 'add-edge', from: 'rfc', to: added.id }, T1);
    p = applyEdit(p, { type: 'delete-node', nodeId: added.id }, T1);
    expect(p.nodes.some((n) => n.id === added.id)).toBe(false);
    expect(p.edges.some((e) => e.from === added.id || e.to === added.id)).toBe(false);
    expect(p.status[added.id]).toBeUndefined();
    const noRelease = applyEdit(p, { type: 'delete-node', nodeId: 'release' }, T1);
    expect(noRelease.nodes.find((n) => n.id === 'maint')?.after).toBeNull();
  });

  it('gives new nodes distinct ids', () => {
    let p = applyEdit(project(), { type: 'add-node', label: 'A', x: 0, y: 0 }, T1);
    p = applyEdit(p, { type: 'add-node', label: 'B', x: 0, y: 0 }, T1);
    const ids = p.nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('refuses an arrow that would make a loop, a self-arrow and a duplicate', () => {
    expect(() => applyEdit(project(), { type: 'add-edge', from: 'maint', to: 'pitch' }, T1)).toThrow(/loop/);
    expect(() => applyEdit(project(), { type: 'add-edge', from: 'qa', to: 'qa' }, T1)).toThrow(PlanEditError);
    expect(() => applyEdit(project(), { type: 'add-edge', from: 'pitch', to: 'prd' }, T1)).toThrow(/already/);
    const p = applyEdit(project(), { type: 'add-edge', from: 'pitch', to: 'design' }, T1);
    expect(p.edges).toContainEqual({ from: 'pitch', to: 'design' });
    const q = applyEdit(p, { type: 'delete-edge', from: 'pitch', to: 'design' }, T1);
    expect(q.edges).not.toContainEqual({ from: 'pitch', to: 'design' });
  });

  it('knows a loop through several nodes', () => {
    const edges = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ];
    expect(wouldCycle(edges, 'c', 'a')).toBe(true);
    expect(wouldCycle(edges, 'a', 'c')).toBe(false);
  });

  it('moves a node, and swaps its detector with fresh words', () => {
    let p = applyEdit(project(), { type: 'move-node', nodeId: 'qa', x: 10.4, y: 20.6 }, T1);
    expect(p.nodes.find((n) => n.id === 'qa')).toMatchObject({ x: 10, y: 21 });
    p = applyEdit(p, { type: 'set-detector', nodeId: 'design', detector: 'after-node' }, T1);
    expect(p.nodes.find((n) => n.id === 'design')).toMatchObject({ detector: 'after-node', after: null, words: {} });
    p = applyEdit(p, { type: 'set-after', nodeId: 'design', after: 'pitch' }, T1);
    expect(states(p).design).toBe('in-progress');
    expect(() => applyEdit(p, { type: 'set-after', nodeId: 'design', after: 'design' }, T1)).toThrow(PlanEditError);
  });

  it("a new detector forgets the old one's detection", () => {
    let p = project({ epicKey: 'GG-1', links: { prd: DOC, rfc: null, design: [] } });
    p = withReads(p, { prd: { status: 'ok', at: T1, value: prd('Approved') } });
    expect(p.status['prd']).toMatchObject({ state: 'completed', detected: 'completed' });
    // The epic is not read yet, so the QA detector cannot tell.
    p = applyEdit(p, { type: 'set-detector', nodeId: 'prd', detector: 'qa-tickets' }, T2);
    expect(p.status['prd']).toMatchObject({ state: 'not-started', detected: null, since: T2, why: 'Not read yet.' });
  });

  it('edits match words, trimmed and distinct, and detection follows them', () => {
    let p = project({ links: { prd: DOC, rfc: null, design: [] } });
    p = withReads(p, { prd: { status: 'ok', at: T1, value: prd('Greenlit') } });
    expect(states(p).prd).toBe('in-progress');
    p = applyEdit(p, { type: 'set-words', nodeId: 'prd', key: 'approved', words: [' greenlit ', 'greenlit', ''] }, T2);
    expect(p.nodes.find((n) => n.id === 'prd')?.words['approved']).toEqual(['greenlit']);
    expect(states(p).prd).toBe('completed');
    expect(() => applyEdit(p, { type: 'set-words', nodeId: 'prd', key: 'nope', words: [] }, T2)).toThrow(PlanEditError);
  });

  it('changing a link forgets its last read', () => {
    let p = project({ links: { prd: DOC, rfc: null, design: [] } });
    p = withReads(p, { prd: { status: 'ok', at: T1, value: prd('Approved') } });
    p = applyEdit(p, { type: 'set-links', links: { prd: `${DOC}?x=1`, rfc: null, design: [] } }, T2);
    expect(p.reads.prd.status).toBe('unread');
    p = applyEdit(p, { type: 'set-epic', epicKey: 'GG-9' }, T2);
    expect(p.epicKey).toBe('GG-9');
    expect(p.reads.epic.status).toBe('unread');
  });
});
