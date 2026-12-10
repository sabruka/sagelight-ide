import type { IsoDate } from '@shared/domain';
import {
  DEFAULT_WORDS,
  PLAN_LIMITS,
  type EpicFacts,
  type EpicMatch,
  type PlanCreateInput,
  type PlanDiscovery,
  type PlanEdit,
  type PlanLinks,
  type PlanProject,
  type PlanProjectSummary,
  type PlanProjectView,
  type PlanRefresh,
  type PlanSuggestion,
  type PrdFacts,
  type Read,
} from '@shared/planning';
import { applyDetection, applyEdit, cleanEpic, cleanPrd, cleanRfc, clip, newProject } from '@shared/planning-engine';
import { classifyFound, classifyStart, sameLink } from '@shared/planning-links';
import type { Clock, PlanningSources, PlanningStore } from './ports';

/** Something Planning cannot do, in words for the owner. */
export class PlanningError extends Error {
  override readonly name = 'PlanningError';
}

export interface PlanningServiceDeps {
  store: PlanningStore;
  sources: PlanningSources;
  clock: Clock;
  newId: () => string;
}

/** A PRD read is a Claude run that opens a Google Doc; an epic read may be one too. */
const READ_TIMEOUT_MS = 180_000;
/** A free refresh reads the PRD again only once its last read, good or failed, is this old. */
const PRD_FRESH_MS = 30 * 60_000;
/** Lookup reads kept for the project created next. */
const DISCOVERED = 10;
const JIRA_PROJECT = /^[A-Z][A-Z0-9_]*$/;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const projectOfKey = (key: string): string => key.slice(0, key.lastIndexOf('-'));

/** What a refresh reads from: a refresh asked for after these changed must read again. */
interface ReadFrom {
  links: PlanLinks;
  epicKey: string | null;
}

const sameReadFrom = (a: ReadFrom, b: ReadFrom): boolean =>
  a.epicKey === b.epicKey &&
  a.links.prd === b.links.prd &&
  a.links.rfc === b.links.rfc &&
  a.links.design.length === b.links.design.length &&
  a.links.design.every((url, i) => url === b.links.design[i]);

interface Running {
  kind: PlanRefresh;
  from: ReadFrom;
  run: Promise<PlanProjectView>;
  /** The one refresh queued behind it, when the links or epic changed while it ran. */
  next: { kind: PlanRefresh; run: Promise<PlanProjectView> } | null;
}

/** Keeps the newest `max` entries. */
function remember<T>(map: Map<string, T>, key: string, value: T, max: number): void {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) {
    if (map.size <= max) break;
    map.delete(old);
  }
}

/**
 * Planning projects: starting one from a link, reading its sources, and every change the owner makes. Each project is
 * a file in the store; every change works its node states out again before it is saved.
 */
export class PlanningService {
  private readonly refreshing = new Map<string, Running>();
  /** What lookups read, by PRD link and epic key, so a project created from one starts with it. */
  private readonly discoveredPrd = new Map<string, Read<PrdFacts>>();
  private readonly discoveredEpic = new Map<string, Read<EpicFacts>>();
  /** Projects just created with lookup reads: their first free refresh does not read those again. */
  private readonly seeded = new Map<string, { prd: boolean; epic: boolean }>();

  constructor(private readonly deps: PlanningServiceDeps) {}

  private now(): IsoDate {
    return this.deps.clock.now().toISOString() as IsoDate;
  }

  list(): PlanProjectSummary[] {
    return this.deps.store.list();
  }

  folder(): string {
    return this.deps.store.folder();
  }

  open(id: string): PlanProjectView {
    const view = this.deps.store.load(id);
    if (!view) throw new PlanningError('That project is no longer in the planning folder.');
    return view;
  }

  create(input: PlanCreateInput): PlanProjectView {
    const title = input.title.trim().replace(/\s+/g, ' ');
    if (title === '') throw new PlanningError('Give the project a title.');
    const now = this.now();
    const fresh = newProject({ id: this.deps.newId(), title, epicKey: input.epicKey, links: input.links, now });
    // What the lookup already read is not read again.
    const { prd } = input.links;
    const prdRead = prd ? [...this.discoveredPrd].find(([url]) => sameLink(url, prd))?.[1] : undefined;
    const epicRead = input.epicKey ? this.discoveredEpic.get(input.epicKey) : undefined;
    const reads = { ...fresh.reads, ...(prdRead && { prd: prdRead }), ...(epicRead && { epic: epicRead }) };
    const project = prdRead || epicRead ? applyDetection({ ...fresh, reads }, now) : fresh;
    const fileName = this.deps.store.save(project);
    if (prdRead || epicRead) this.seeded.set(project.id, { prd: !!prdRead, epic: !!epicRead });
    return { project, fileName };
  }

  remove(id: string): void {
    if (!this.deps.store.remove(id)) throw new PlanningError('That project is no longer in the planning folder.');
  }

  edit(id: string, edit: PlanEdit): PlanProjectView {
    const project = applyEdit(this.open(id).project, edit, this.now());
    return { project, fileName: this.deps.store.save(project) };
  }

  /**
   * Reads the linked sources again, then works the states out. `all` (↻) reads every source. `free` (opening, the
   * timer, a new link or epic) reads the PRD, a Claude run, only when it is unread or its last read (good or failed) is 30 minutes
   * old; right after a project is created it skips what the lookup read. One at a time per project: a refresh asked
   * for while one runs gets that run, unless the links or epic changed since it started (or ↻ asks during a free one);
   * then one more runs after it, and every such ask gets that later run.
   */
  refresh(id: string, kind: PlanRefresh = 'all'): Promise<PlanProjectView> {
    const running = this.refreshing.get(id);
    if (!running) return this.begin(id, kind);
    if (running.next) {
      if (kind === 'all') running.next.kind = 'all';
      return running.next.run;
    }
    const upgrade = kind === 'all' && running.kind === 'free';
    if (!upgrade && !this.changedSince(id, running.from)) return running.run;
    const queued = { kind };
    const run = running.run
      .catch(() => undefined)
      .then(() => this.begin(id, queued.kind))
      .finally(() => {
        // `begin` replaced the entry unless it failed to start.
        if (this.refreshing.get(id) === running) this.refreshing.delete(id);
      });
    running.next = Object.assign(queued, { run });
    return run;
  }

  private changedSince(id: string, from: ReadFrom): boolean {
    try {
      const view = this.deps.store.load(id);
      return view !== null && !sameReadFrom(view.project, from);
    } catch {
      return false; // The running refresh fails on the same file and says why.
    }
  }

  private begin(id: string, kind: PlanRefresh): Promise<PlanProjectView> {
    let project: PlanProject;
    try {
      project = this.open(id).project;
    } catch (error) {
      return Promise.reject(error);
    }
    const from = { links: project.links, epicKey: project.epicKey };
    const running: Running = { kind, from, run: this.readAll(id, project, kind), next: null };
    running.run = running.run.finally(() => {
      // A queued refresh takes the entry over when it starts.
      if (this.refreshing.get(id) === running && !running.next) this.refreshing.delete(id);
    });
    this.refreshing.set(id, running);
    return running.run;
  }

  private async readAll(id: string, project: PlanProject, kind: PlanRefresh): Promise<PlanProjectView> {
    const { links, epicKey, reads: last } = project;
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    const { sources } = this.deps;
    const seeded = this.seeded.get(id);
    this.seeded.delete(id);
    const free = kind === 'free';
    const prdStale =
      last.prd.status === 'unread' || this.deps.clock.now().getTime() - Date.parse(last.prd.at) >= PRD_FRESH_MS;
    // A seed counts only while it is still the read: a new link or epic leaves the read unread.
    const keepPrd = free && !!seeded?.prd && last.prd.status === 'ok';
    const keepEpic = free && !!seeded?.epic && last.epic.status === 'ok';
    const readPrd = !!links.prd && !keepPrd && (!free || prdStale);
    const readEpic = !!epicKey && !keepEpic;
    const [prd, rfc, epic] = await Promise.all([
      readPrd && links.prd ? this.settle(sources.readPrd(links.prd, signal), cleanPrd) : null,
      links.rfc ? this.settle(sources.readRfc(links.rfc, signal), cleanRfc) : null,
      readEpic && epicKey ? this.settle(sources.readEpic(epicKey, signal), cleanEpic) : null,
    ]);
    // The owner may have changed a link or the epic while the reads ran: a read for the old one is dropped.
    const latest = this.open(id).project;
    const reads = { ...latest.reads };
    if (prd && latest.links.prd === links.prd) reads.prd = prd;
    if (rfc && latest.links.rfc === links.rfc) reads.rfc = rfc;
    if (epic && latest.epicKey === epicKey) reads.epic = epic;
    const now = this.now();
    const next = applyDetection({ ...latest, reads, updatedAt: now }, now);
    return { project: next, fileName: this.deps.store.save(next) };
  }

  /** A read as the project keeps it: its facts cleaned to fit the file, or why it failed, cut to length. */
  private async settle<T>(read: Promise<T>, clean: (value: T) => T): Promise<Read<T>> {
    try {
      const value = clean(await read);
      return { status: 'ok', at: this.now(), value };
    } catch (error) {
      return { status: 'error', at: this.now(), message: clip(messageOf(error), PLAN_LIMITS.message) };
    }
  }

  /**
   * What starting a project from `link` finds. An epic is read for its title and links. Anything else: the PRD is read
   * for a linked epic (an RFC's own PRD link too); failing that Jira is searched by the title for epics; and a new epic
   * named after the title is offered whenever none is linked. Design links are never opened.
   */
  async discover(link: string, title: string): Promise<PlanDiscovery> {
    const start = classifyStart(link);
    if (!start) throw new PlanningError('Paste a Jira epic, or a PRD, RFC or design link.');
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    const { sources } = this.deps;
    const hosts = [...(DEFAULT_WORDS['link-present']['hosts'] ?? [])];
    const notes: string[] = [];
    const suggestions: PlanSuggestion[] = [];
    const links: PlanLinks = { prd: null, rfc: null, design: [] };
    let name = title.trim();
    let epic: EpicMatch | null = null;
    let epicFrom: PlanDiscovery['epicFrom'] = null;
    let jiraProject: string | null = null;

    const suggest = (from: PlanSuggestion['from'], kind: PlanSuggestion['kind'], url: string) => {
      const own = [links.prd, links.rfc, ...links.design].some((have) => have !== null && sameLink(have, url));
      if (!own && !suggestions.some((s) => sameLink(s.url, url))) suggestions.push({ kind, url, from });
    };
    const suggestFound = (from: PlanSuggestion['from'], urls: readonly string[]) => {
      for (const url of urls) {
        const kind = classifyFound(url, hosts);
        if (kind) suggest(from, kind, url);
      }
    };
    const takeEpic = (facts: EpicFacts, from: 'link' | 'prd') => {
      epic = { key: facts.key, summary: facts.summary };
      epicFrom = from;
      name ||= facts.summary;
      suggestFound('epic', facts.links);
    };
    const readEpicFrom = async (key: string, from: 'link' | 'prd') => {
      try {
        const facts = await sources.readEpic(key, signal);
        const read: Read<EpicFacts> = { status: 'ok', at: this.now(), value: cleanEpic(facts) };
        remember(this.discoveredEpic, facts.key, read, DISCOVERED);
        takeEpic(facts, from);
      } catch (error) {
        if (from === 'link') throw error;
        notes.push(`The PRD links ${key}, but it couldn't be read: ${messageOf(error)}`);
        epic = { key, summary: '' };
        epicFrom = from;
      }
    };
    const readPrd = async (url: string): Promise<PrdFacts | null> => {
      try {
        const prd = await sources.readPrd(url, signal);
        remember(this.discoveredPrd, url, { status: 'ok', at: this.now(), value: cleanPrd(prd) }, DISCOVERED);
        name ||= prd.title ?? '';
        jiraProject = prd.jiraProject;
        for (const rfc of prd.rfcLinks) suggest('prd', 'rfc', rfc);
        for (const design of prd.designLinks) suggest('prd', 'design', design);
        if (prd.epicKey) await readEpicFrom(prd.epicKey, 'prd');
        return prd;
      } catch (error) {
        notes.push(`Couldn't read the PRD: ${messageOf(error)}`);
        return null;
      }
    };

    switch (start.kind) {
      case 'epic':
        await readEpicFrom(start.key, 'link');
        break;
      case 'prd':
        links.prd = start.url;
        await readPrd(start.url);
        break;
      case 'rfc': {
        links.rfc = start.url;
        try {
          const rfc = await sources.readRfc(start.url, signal);
          name ||= rfc.title;
          suggestFound('rfc', rfc.links);
          const prdLink = suggestions.find((s) => s.kind === 'prd')?.url;
          if (prdLink) await readPrd(prdLink);
        } catch (error) {
          notes.push(`Couldn't read the RFC: ${messageOf(error)}`);
        }
        break;
      }
      case 'design':
        links.design = [start.url];
        break;
    }

    let matches: EpicMatch[] = [];
    let proposal: PlanDiscovery['proposal'] = null;
    if (!epic) {
      if (name) {
        try {
          matches = await sources.searchEpics(name, signal);
        } catch (error) {
          notes.push(`Couldn't search Jira for epics: ${messageOf(error)}`);
        }
      }
      const fromMatch = matches[0] ? projectOfKey(matches[0].key) : '';
      proposal = { summary: name, projectKey: jiraProject ?? fromMatch };
    }
    return { start: start.kind, title: name, epic, epicFrom, matches, proposal, links, suggestions, notes };
  }

  async searchEpics(text: string): Promise<EpicMatch[]> {
    const query = text.trim();
    if (query === '') return [];
    return this.deps.sources.searchEpics(query, AbortSignal.timeout(READ_TIMEOUT_MS));
  }

  async createEpic(input: { summary: string; projectKey: string }): Promise<EpicMatch> {
    const summary = input.summary.trim().replace(/\s+/g, ' ');
    const projectKey = input.projectKey.trim().toUpperCase();
    if (summary === '') throw new PlanningError('Name the epic.');
    if (!JIRA_PROJECT.test(projectKey)) throw new PlanningError('Name the Jira project by its key, such as GG.');
    return this.deps.sources.createEpic({ summary, projectKey }, AbortSignal.timeout(READ_TIMEOUT_MS));
  }
}
