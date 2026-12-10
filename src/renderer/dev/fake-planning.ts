// Planning for the dev fake: projects in memory, worked out by the same rules main uses. Epics, PRDs and RFCs are
// invented; nothing here reads Jira, Drive or Confluence.

import type { IsoDate } from '@shared/domain';
import type { PlanningApi } from '@shared/ipc';
import type { EpicFacts, PlanDiscovery, PlanProject, PlanProjectView, PlanReads } from '@shared/planning';
import { applyDetection, applyEdit, newProject } from '@shared/planning-engine';
import { classifyStart, projectFileName } from '@shared/planning-links';

const LATENCY_MS = 150;
const FOLDER = '/Users/you/Documents/Sagelight Planning';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An invented epic for any key: half its tickets moving, one QA ticket. */
function inventedEpic(key: string): EpicFacts {
  const project = key.slice(0, key.lastIndexOf('-'));
  return {
    key,
    summary: 'Invented checkout redesign',
    status: 'In Progress',
    category: 'indeterminate',
    flagged: false,
    links: ['https://www.figma.com/file/invented/Checkout'],
    children: [
      {
        key: `${project}-901`,
        summary: 'Build the new cart',
        status: 'In Progress',
        category: 'indeterminate',
        labels: [],
      },
      { key: `${project}-902`, summary: 'Wire up payments', status: 'Done', category: 'done', labels: [] },
      { key: `${project}-903`, summary: '[QA] Checkout pass', status: 'To Do', category: 'new', labels: ['QA'] },
    ],
  };
}

export function createFakePlanning(clock: () => Date): PlanningApi {
  const projects = new Map<string, PlanProject>();
  let sequence = 0;
  const now = () => clock().toISOString() as IsoDate;
  const view = (project: PlanProject): PlanProjectView =>
    structuredClone({ project, fileName: projectFileName(project.title, project.epicKey) });
  const get = (id: string): PlanProject => {
    const project = projects.get(id);
    if (!project) throw new Error('That project is no longer in the planning folder.');
    return project;
  };
  const reply = async <T>(make: () => T): Promise<T> => {
    await wait(LATENCY_MS);
    return structuredClone(make());
  };

  return {
    list: () =>
      reply(() =>
        [...projects.values()]
          .map((p) => ({ id: p.id, title: p.title, epicKey: p.epicKey, fileName: projectFileName(p.title, p.epicKey) }))
          .sort((a, b) => a.title.localeCompare(b.title)),
      ),
    folder: () => reply(() => FOLDER),
    open: (id) => reply(() => view(get(id))),
    refresh: async (id) => {
      await wait(LATENCY_MS * 4);
      const project = get(id);
      const at = now();
      const reads: PlanReads = { ...project.reads };
      if (project.links.prd) {
        reads.prd = {
          status: 'ok',
          at,
          value: {
            title: project.title,
            status: 'In review',
            epicKey: project.epicKey,
            jiraProject: 'PLAT',
            rfcLinks: [],
            designLinks: ['https://www.figma.com/file/invented/Checkout'],
          },
        };
      }
      if (project.links.rfc)
        reads.rfc = { status: 'ok', at, value: { title: 'Invented RFC', status: 'Draft', links: [] } };
      if (project.epicKey) reads.epic = { status: 'ok', at, value: inventedEpic(project.epicKey) };
      const next = applyDetection({ ...project, reads, updatedAt: at }, at);
      projects.set(id, next);
      return view(next);
    },
    discover: ({ link, title }) =>
      reply((): PlanDiscovery => {
        const start = classifyStart(link);
        if (!start) throw new Error('Paste a Jira epic, or a PRD, RFC or design link.');
        const links = { prd: null as string | null, rfc: null as string | null, design: [] as string[] };
        if (start.kind === 'prd') links.prd = start.url;
        if (start.kind === 'rfc') links.rfc = start.url;
        if (start.kind === 'design') links.design = [start.url];
        if (start.kind === 'epic') {
          const epic = inventedEpic(start.key);
          return {
            start: 'epic',
            title: title || epic.summary,
            epic: { key: epic.key, summary: epic.summary },
            epicFrom: 'link',
            matches: [],
            proposal: null,
            links,
            suggestions: [{ kind: 'design', url: epic.links[0]!, from: 'epic' }],
            notes: [],
          };
        }
        const name = title || (start.kind === 'design' ? '' : 'Invented checkout redesign');
        return {
          start: start.kind,
          title: name,
          epic: null,
          epicFrom: null,
          matches: name ? [{ key: 'PLAT-400', summary: 'Invented checkout v1' }] : [],
          proposal: { summary: name, projectKey: 'PLAT' },
          links,
          suggestions: [],
          notes: [],
        };
      }),
    searchEpics: ({ text }) => reply(() => (text.trim() ? [{ key: 'PLAT-400', summary: 'Invented checkout v1' }] : [])),
    createEpic: ({ summary, projectKey }) =>
      reply(() => ({ key: `${projectKey.toUpperCase()}-${700 + ++sequence}`, summary })),
    create: (input) =>
      reply(() => {
        if (input.title.trim() === '') throw new Error('Give the project a title.');
        const project = newProject({
          id: `fake-${++sequence}`,
          title: input.title.trim(),
          epicKey: input.epicKey,
          links: input.links,
          now: now(),
        });
        projects.set(project.id, project);
        return view(project);
      }),
    remove: (id) =>
      reply(() => {
        get(id);
        projects.delete(id);
      }),
    edit: ({ id, edit }) =>
      reply(() => {
        const next = applyEdit(get(id), edit, now());
        projects.set(id, next);
        return view(next);
      }),
  };
}
