import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { EpicFacts, EpicMatch, PlanProject, PlanProjectView, PrdFacts, RfcFacts } from '@shared/planning';
import { projectFileName } from '@shared/planning-links';
import { JsonProjectStore } from '../infra/planning/json-project-store';
import type { PlanningSources, PlanningStore } from './ports';
import { PlanningError, PlanningService } from './planning-service';

const DOC = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit';
const PAGE = 'https://acme.atlassian.net/wiki/spaces/ENG/pages/123/Checkout+RFC';
const FIGMA = 'https://www.figma.com/file/abc/Checkout';

/** Projects in a Map, named as the real store names them. */
function memoryStore(): PlanningStore & { files: Map<string, PlanProject> } {
  const files = new Map<string, PlanProject>();
  const nameOf = (id: string) => [...files].find(([, p]) => p.id === id)?.[0];
  return {
    files,
    folder: () => '/plans',
    list: () => [...files].map(([fileName, p]) => ({ id: p.id, title: p.title, epicKey: p.epicKey, fileName })),
    load: (id): PlanProjectView | null => {
      const name = nameOf(id);
      return name ? { project: structuredClone(files.get(name)!), fileName: name } : null;
    },
    save: (project) => {
      const old = nameOf(project.id);
      if (old) files.delete(old);
      const name = projectFileName(project.title, project.epicKey);
      files.set(name, structuredClone(project));
      return name;
    },
    remove: (id) => {
      const name = nameOf(id);
      return name ? files.delete(name) : false;
    },
  };
}

const prdFacts = (over: Partial<PrdFacts> = {}): PrdFacts => ({
  title: 'Checkout redesign',
  status: 'Draft',
  epicKey: null,
  jiraProject: null,
  rfcLinks: [],
  designLinks: [],
  ...over,
});
const epicFacts = (over: Partial<EpicFacts> = {}): EpicFacts => ({
  key: 'GG-1',
  summary: 'Checkout redesign',
  status: 'In Progress',
  category: 'indeterminate',
  flagged: false,
  links: [],
  children: [],
  ...over,
});

interface FakeSources extends PlanningSources {
  calls: string[];
}

function fakeSources(over: {
  prd?: (url: string) => PrdFacts;
  rfc?: (url: string) => RfcFacts;
  epic?: (key: string) => EpicFacts;
  search?: (text: string) => EpicMatch[];
}): FakeSources {
  const calls: string[] = [];
  const need = <T>(what: string, fn: ((arg: string) => T) | undefined, arg: string): Promise<T> => {
    calls.push(`${what} ${arg}`);
    if (!fn) return Promise.reject(new Error(`no ${what} in this test`));
    try {
      return Promise.resolve(fn(arg));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  return {
    calls,
    readPrd: (url) => need('prd', over.prd, url),
    readRfc: (url) => need('rfc', over.rfc, url),
    readEpic: (key) => need('epic', over.epic, key),
    searchEpics: (text) => need('search', over.search, text),
    createEpic: async ({ summary, projectKey }) => {
      calls.push(`create ${projectKey} ${summary}`);
      return { key: `${projectKey}-77`, summary };
    },
  };
}

let tick = 0;
type MemoryStore = ReturnType<typeof memoryStore>;

/** A clock that advances a minute each time it is read, unless a test sets `at` (minutes past 9:00) itself. */
function service<S extends PlanningStore = MemoryStore>(
  sources: FakeSources,
  store: S = memoryStore() as PlanningStore as S,
  clock: { at: number | null } = { at: null },
) {
  tick = 0;
  let id = 0;
  return {
    store,
    clock,
    planning: new PlanningService({
      store,
      sources,
      clock: { now: () => new Date(Date.UTC(2026, 11, 10, 9, clock.at ?? tick++)) },
      newId: () => `id-${++id}`,
    }),
  };
}

const count = (sources: FakeSources, what: string): number => sources.calls.filter((c) => c.startsWith(what)).length;

/** A read that waits until the test lets it go; once let go, later reads answer straight away. */
function held<T>(): { read: () => Promise<T>; release: (value: T) => void } {
  const waiting: ((value: T) => void)[] = [];
  let answer: { value: T } | null = null;
  return {
    read: () => (answer ? Promise.resolve(answer.value) : new Promise<T>((resolve) => waiting.push(resolve))),
    release: (value) => {
      answer = { value };
      waiting.splice(0).forEach((resolve) => resolve(value));
    },
  };
}

describe('PlanningService.discover', () => {
  it('starts from an epic: its summary is the title, and its links are suggested', async () => {
    const sources = fakeSources({ epic: () => epicFacts({ links: [PAGE, FIGMA, 'https://example.com/x'] }) });
    const { planning } = service(sources);

    const found = await planning.discover('https://acme.atlassian.net/browse/gg-1', '');

    expect(found).toMatchObject({
      start: 'epic',
      title: 'Checkout redesign',
      epic: { key: 'GG-1', summary: 'Checkout redesign' },
      epicFrom: 'link',
      matches: [],
      proposal: null,
      links: { prd: null, rfc: null, design: [] },
    });
    expect(found.suggestions).toEqual([
      { kind: 'rfc', url: PAGE, from: 'epic' },
      { kind: 'design', url: FIGMA, from: 'epic' },
    ]);
    expect(sources.calls).toEqual(['epic GG-1']);
  });

  it('reads the PRD first, and takes the epic it links without searching Jira', async () => {
    const sources = fakeSources({
      prd: () => prdFacts({ epicKey: 'GG-1', rfcLinks: [PAGE], designLinks: [FIGMA] }),
      epic: () => epicFacts(),
    });
    const { planning } = service(sources);

    const found = await planning.discover(DOC, '');

    expect(found).toMatchObject({
      start: 'prd',
      title: 'Checkout redesign',
      epic: { key: 'GG-1' },
      epicFrom: 'prd',
      links: { prd: DOC, rfc: null, design: [] },
    });
    expect(found.suggestions.map((s) => s.url)).toEqual([PAGE, FIGMA]);
    expect(sources.calls).toEqual([`prd ${DOC}`, 'epic GG-1']);
  });

  it('searches Jira by the title when the PRD links no epic, and offers a new epic too', async () => {
    const sources = fakeSources({
      prd: () => prdFacts({ jiraProject: 'GG' }),
      search: () => [{ key: 'GG-9', summary: 'Checkout redesign v1' }],
    });
    const { planning } = service(sources);

    const found = await planning.discover(DOC, '');

    expect(found.epic).toBeNull();
    expect(found.matches).toEqual([{ key: 'GG-9', summary: 'Checkout redesign v1' }]);
    expect(found.proposal).toEqual({ summary: 'Checkout redesign', projectKey: 'GG' });
    expect(sources.calls).toEqual([`prd ${DOC}`, 'search Checkout redesign']);
  });

  it('offers a new epic named after the title when nothing is found, in the PRD project or the matches', async () => {
    const none = service(fakeSources({ prd: () => prdFacts(), search: () => [] })).planning;
    expect((await none.discover(DOC, 'My title')).proposal).toEqual({ summary: 'My title', projectKey: '' });
  });

  it('reads the PRD an RFC links, for the epic', async () => {
    const sources = fakeSources({
      rfc: () => ({ title: 'RFC: Checkout', status: 'Draft', links: [DOC, FIGMA] }),
      prd: () => prdFacts({ epicKey: 'GG-1' }),
      epic: () => epicFacts(),
    });
    const { planning } = service(sources);

    const found = await planning.discover(PAGE, '');

    expect(found).toMatchObject({ start: 'rfc', title: 'RFC: Checkout', epic: { key: 'GG-1' }, epicFrom: 'prd' });
    expect(found.links).toEqual({ prd: null, rfc: PAGE, design: [] });
    expect(found.suggestions).toEqual([
      { kind: 'prd', url: DOC, from: 'rfc' },
      { kind: 'design', url: FIGMA, from: 'rfc' },
    ]);
    expect(sources.calls).toEqual([`rfc ${PAGE}`, `prd ${DOC}`, 'epic GG-1']);
  });

  it('never opens a design link; with no title it searches nothing', async () => {
    const sources = fakeSources({});
    const { planning } = service(sources);

    const found = await planning.discover('https://proto.vercel.app/checkout', '');

    expect(found).toMatchObject({
      start: 'design',
      title: '',
      links: { prd: null, rfc: null, design: ['https://proto.vercel.app/checkout'] },
      matches: [],
      proposal: { summary: '', projectKey: '' },
    });
    expect(sources.calls).toEqual([]);
  });

  it('notes what it could not read and carries on', async () => {
    const sources = fakeSources({
      prd: () => {
        throw new Error('Google Drive is not connected');
      },
      search: () => [],
    });
    const { planning } = service(sources);

    const found = await planning.discover(DOC, 'Checkout');

    expect(found.notes).toEqual(["Couldn't read the PRD: Google Drive is not connected"]);
    expect(found.proposal).toEqual({ summary: 'Checkout', projectKey: '' });
  });

  it('refuses something that is not a link', async () => {
    await expect(service(fakeSources({})).planning.discover('hello there', '')).rejects.toThrow(PlanningError);
  });
});

describe('PlanningService projects', () => {
  it('creates, lists, renames on attaching an epic, and deletes', async () => {
    const { planning, store } = service(fakeSources({}));

    const view = planning.create({
      title: 'Checkout redesign',
      epicKey: null,
      links: { prd: null, rfc: null, design: [] },
    });
    expect(view.fileName).toBe('checkout_redesign.json');
    expect(planning.list()).toEqual([
      { id: 'id-1', title: 'Checkout redesign', epicKey: null, fileName: 'checkout_redesign.json' },
    ]);

    const attached = planning.edit('id-1', { type: 'set-epic', epicKey: 'GG-1' });
    expect(attached.fileName).toBe('GG-1_checkout_redesign.json');
    expect([...store.files.keys()]).toEqual(['GG-1_checkout_redesign.json']);

    planning.remove('id-1');
    expect(planning.list()).toEqual([]);
    expect(() => planning.open('id-1')).toThrow(PlanningError);
  });

  it('refuses a project with no title', () => {
    const { planning } = service(fakeSources({}));
    expect(() => planning.create({ title: '  ', epicKey: null, links: { prd: null, rfc: null, design: [] } })).toThrow(
      /title/,
    );
  });

  it('refresh reads each linked source and works the states out', async () => {
    const sources = fakeSources({
      prd: () => prdFacts({ status: 'Approved' }),
      rfc: () => ({ title: 'RFC', status: 'In review', links: [] }),
      epic: () =>
        epicFacts({
          children: [{ key: 'GG-2', summary: '[QA] pass', status: 'In QA', category: 'indeterminate', labels: [] }],
        }),
    });
    const { planning } = service(sources);
    planning.create({ title: 'Checkout', epicKey: 'GG-1', links: { prd: DOC, rfc: PAGE, design: [FIGMA] } });

    const view = await planning.refresh('id-1');

    const state = (id: string) => view.project.status[id]?.state;
    expect([state('pitch'), state('prd'), state('design'), state('rfc'), state('dev'), state('qa')]).toEqual([
      'completed',
      'completed',
      'in-progress',
      'in-progress',
      'in-progress',
      'in-progress',
    ]);
    expect(sources.calls.sort()).toEqual([`epic GG-1`, `prd ${DOC}`, `rfc ${PAGE}`].sort());
  });

  it('a free refresh reads the PRD only when unread or last read 30 minutes ago; a full one always reads it', async () => {
    const sources = fakeSources({ prd: () => prdFacts({ status: 'Approved' }), epic: () => epicFacts() });
    const { planning, clock } = service(sources, memoryStore(), { at: 0 });
    planning.create({ title: 'Checkout', epicKey: 'GG-1', links: { prd: DOC, rfc: null, design: [] } });

    await planning.refresh('id-1', 'free');
    expect(count(sources, 'prd')).toBe(1);

    clock.at = 29;
    const view = await planning.refresh('id-1', 'free');
    expect(count(sources, 'prd')).toBe(1);
    expect(count(sources, 'epic')).toBe(2);
    expect(view.project.status['prd']?.state).toBe('completed');

    clock.at = 31;
    await planning.refresh('id-1', 'free');
    expect(count(sources, 'prd')).toBe(2);

    await planning.refresh('id-1', 'all');
    expect(count(sources, 'prd')).toBe(3);
  });

  it('a failed PRD read waits 30 minutes before a free refresh tries again, so a disconnected Drive costs one run', async () => {
    const sources = fakeSources({
      prd: () => {
        throw new Error('Google Drive is not connected');
      },
    });
    const { planning, clock } = service(sources, memoryStore(), { at: 0 });
    planning.create({ title: 'Checkout', epicKey: null, links: { prd: DOC, rfc: null, design: [] } });

    await planning.refresh('id-1', 'free');
    clock.at = 20;
    await planning.refresh('id-1', 'free');
    expect(count(sources, 'prd')).toBe(1);
    clock.at = 31;
    await planning.refresh('id-1', 'free');
    expect(count(sources, 'prd')).toBe(2);
    await planning.refresh('id-1', 'all');
    expect(count(sources, 'prd')).toBe(3);
  });

  it('opening and accepting three suggestions read the PRD at most once', async () => {
    const sources = fakeSources({
      prd: () => prdFacts({ rfcLinks: [PAGE], designLinks: [FIGMA, `${FIGMA}2`] }),
      rfc: () => ({ title: 'RFC', status: 'Draft', links: [] }),
      epic: () => epicFacts(),
    });
    const { planning, clock } = service(sources, memoryStore(), { at: 0 });
    planning.create({ title: 'Checkout', epicKey: 'GG-1', links: { prd: DOC, rfc: null, design: [] } });

    // As the board does it: open, then each accept is an edit and a refresh, none awaited.
    const runs = [planning.refresh('id-1', 'free')];
    const accepts = [
      { prd: DOC, rfc: PAGE, design: [] },
      { prd: DOC, rfc: PAGE, design: [FIGMA] },
      { prd: DOC, rfc: PAGE, design: [FIGMA, `${FIGMA}2`] },
    ];
    for (const links of accepts) {
      clock.at = (clock.at ?? 0) + 1;
      planning.edit('id-1', { type: 'set-links', links });
      runs.push(planning.refresh('id-1', 'free'));
    }
    await Promise.all(runs);
    // And once more, after the dust settles: opening the tab again.
    clock.at = 10;
    await planning.refresh('id-1', 'free');

    expect(count(sources, 'prd')).toBe(1);
    expect(planning.open('id-1').project.reads.rfc.status).toBe('ok');
  });

  it('a project created from a lookup keeps what the lookup read: opening it reads neither again', async () => {
    const sources = fakeSources({ prd: () => prdFacts({ epicKey: 'GG-1' }), epic: () => epicFacts() });
    const { planning } = service(sources);
    await planning.discover(DOC, '');
    expect(sources.calls).toEqual([`prd ${DOC}`, 'epic GG-1']);

    const created = planning.create({ title: 'Checkout', epicKey: 'GG-1', links: { prd: DOC, rfc: null, design: [] } });
    expect(created.project.reads.prd).toMatchObject({ status: 'ok', value: { status: 'Draft' } });
    expect(created.project.reads.epic).toMatchObject({ status: 'ok', value: { key: 'GG-1' } });
    expect(created.project.status['prd']?.state).toBe('in-progress');
    expect(created.project.status['dev']?.state).toBe('in-progress');

    await planning.refresh('id-1', 'free');
    expect(sources.calls).toEqual([`prd ${DOC}`, 'epic GG-1']);
  });

  it('a project created from a lookup still reads an epic attached before its first refresh', async () => {
    const sources = fakeSources({ prd: () => prdFacts({ epicKey: 'GG-1' }), epic: (key) => epicFacts({ key }) });
    const { planning } = service(sources);
    await planning.discover(DOC, '');
    planning.create({ title: 'Checkout', epicKey: 'GG-1', links: { prd: DOC, rfc: null, design: [] } });
    planning.edit('id-1', { type: 'set-epic', epicKey: 'GG-7' });

    const view = await planning.refresh('id-1', 'free');
    expect(view.project.reads.epic).toMatchObject({ status: 'ok', value: { key: 'GG-7' } });
  });

  it('a lookup of another PRD or epic seeds nothing', async () => {
    const sources = fakeSources({ prd: () => prdFacts({ epicKey: 'GG-1' }), epic: () => epicFacts() });
    const { planning } = service(sources);
    await planning.discover(DOC, '');

    const created = planning.create({
      title: 'Checkout',
      epicKey: 'GG-2',
      links: { prd: `${DOC}x`, rfc: null, design: [] },
    });
    expect(created.project.reads).toMatchObject({ prd: { status: 'unread' }, epic: { status: 'unread' } });
  });

  it('a full refresh asked for during a free one runs after it, so ↻ still reads the PRD', async () => {
    const sources = fakeSources({ prd: () => prdFacts({ status: 'Approved' }) });
    const { planning } = service(sources);
    planning.create({ title: 'Checkout', epicKey: null, links: { prd: DOC, rfc: null, design: [] } });
    await planning.refresh('id-1');

    const free = planning.refresh('id-1', 'free');
    const full = planning.refresh('id-1');
    expect(planning.refresh('id-1', 'free')).toBe(full);
    await Promise.all([free, full]);
    expect(sources.calls.filter((c) => c.startsWith('prd'))).toHaveLength(2);
  });

  it('a failed read keeps the last state and says why', async () => {
    let fail = false;
    const sources = fakeSources({
      prd: () => {
        if (fail) throw new Error('Claude is off');
        return prdFacts({ status: 'Approved' });
      },
    });
    const { planning } = service(sources);
    planning.create({ title: 'Checkout', epicKey: null, links: { prd: DOC, rfc: null, design: [] } });
    const first = await planning.refresh('id-1');
    fail = true;
    const second = await planning.refresh('id-1');
    expect(second.project.status['prd']).toMatchObject({
      state: 'completed',
      since: first.project.status['prd']?.since,
    });
    expect(second.project.status['prd']?.why).toContain('Claude is off');
  });

  it('drops a read whose link changed while it ran', async () => {
    let release: (facts: PrdFacts) => void = () => {};
    const sources = fakeSources({});
    sources.readPrd = () => new Promise<PrdFacts>((resolve) => (release = resolve));
    const { planning } = service(sources);
    planning.create({ title: 'Checkout', epicKey: null, links: { prd: DOC, rfc: null, design: [] } });

    const running = planning.refresh('id-1');
    planning.edit('id-1', { type: 'set-links', links: { prd: `${DOC}2`, rfc: null, design: [] } });
    release(prdFacts({ status: 'Approved' }));
    const view = await running;

    expect(view.project.reads.prd.status).toBe('unread');
    expect(view.project.links.prd).toBe(`${DOC}2`);
  });

  it('saves an oversized message and status and drops empty links, and the project still reopens', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sagelight-planning-'));
    try {
      const sources = fakeSources({
        prd: () => prdFacts({ status: `Draft ${'x'.repeat(5000)}`, rfcLinks: [''], designLinks: ['x'.repeat(3000)] }),
        rfc: () => ({ title: 'RFC', status: 'y'.repeat(5000), links: ['', ` ${'z'.repeat(2500)}`, FIGMA] }),
        epic: () => {
          throw new Error(`Jira said: ${'e'.repeat(5000)}`);
        },
      });
      const { planning } = service(sources, new JsonProjectStore(() => dir));
      planning.create({ title: 'Checkout', epicKey: 'GG-1', links: { prd: DOC, rfc: PAGE, design: [] } });

      const view = await planning.refresh('id-1');
      const reopened = planning.open('id-1').project;

      expect(reopened).toEqual(view.project);
      const { prd, rfc, epic } = reopened.reads;
      expect(prd.status === 'ok' && prd.value.rfcLinks.length + prd.value.designLinks.length).toBe(0);
      expect(rfc.status === 'ok' && rfc.value.links).toEqual([FIGMA]);
      expect(rfc.status === 'ok' && rfc.value.status?.length).toBeLessThanOrEqual(500);
      expect(epic.status === 'error' && epic.message.length).toBeLessThanOrEqual(2000);
      for (const status of Object.values(reopened.status)) expect(status.why.length).toBeLessThanOrEqual(2000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a refresh asked for while one runs, after the links changed, runs once more and returns that run', async () => {
    const prd = held<PrdFacts>();
    const sources = fakeSources({ rfc: () => ({ title: 'RFC', status: 'Approved', links: [] }) });
    sources.readPrd = () => prd.read();
    const { planning } = service(sources);
    planning.create({ title: 'Checkout', epicKey: null, links: { prd: DOC, rfc: null, design: [] } });

    const first = planning.refresh('id-1', 'free');
    expect(planning.refresh('id-1', 'free')).toBe(first);
    planning.edit('id-1', { type: 'set-links', links: { prd: DOC, rfc: PAGE, design: [] } });
    const second = planning.refresh('id-1', 'free');
    expect(second).not.toBe(first);
    expect(planning.refresh('id-1', 'free')).toBe(second);
    expect(planning.refresh('id-1', 'all')).toBe(second);
    prd.release(prdFacts({ status: 'Approved' }));

    expect((await first).project.reads.rfc.status).toBe('unread');
    const view = await second;
    expect(view.project.reads.rfc.status).toBe('ok');
    expect(view.project.status['rfc']?.state).toBe('completed');
    expect(count(sources, 'rfc')).toBe(1);
  });

  it('a refresh asked for while one runs, after the epic changed, reads the new epic', async () => {
    const prd = held<PrdFacts>();
    const sources = fakeSources({ epic: (key) => epicFacts({ key }) });
    sources.readPrd = () => prd.read();
    const { planning } = service(sources);
    planning.create({ title: 'Checkout', epicKey: null, links: { prd: DOC, rfc: null, design: [] } });

    const first = planning.refresh('id-1', 'free');
    planning.edit('id-1', { type: 'set-epic', epicKey: 'GG-7' });
    const second = planning.refresh('id-1', 'free');
    prd.release(prdFacts());

    await first;
    expect((await second).project.reads.epic).toMatchObject({ status: 'ok', value: { key: 'GG-7' } });
  });

  it('creates an epic through the sources', async () => {
    const sources = fakeSources({});
    const { planning } = service(sources);
    await expect(planning.createEpic({ summary: ' Checkout ', projectKey: 'gg' })).resolves.toEqual({
      key: 'GG-77',
      summary: 'Checkout',
    });
    await expect(planning.createEpic({ summary: '', projectKey: 'GG' })).rejects.toThrow(PlanningError);
    await expect(planning.createEpic({ summary: 'x', projectKey: 'not a key' })).rejects.toThrow(PlanningError);
  });
});
