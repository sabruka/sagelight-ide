// Planning's rules, pure: what each detector finds, which state a node shows and since when, and every edit to a
// project's flow. Main runs them on every change; the dev fake runs the same ones.

import type { IsoDate } from './domain';
import {
  DEFAULT_FLOW,
  DETECTOR_INFO,
  PLAN_LIMITS,
  PLAN_STATE_LABEL,
  UNREAD,
  defaultWords,
  nodeWords,
  type EpicFacts,
  type EpicTicket,
  type NodeStatus,
  type PlanEdge,
  type PlanEdit,
  type PlanLinks,
  type PlanNode,
  type PlanProject,
  type PlanState,
  type PrdFacts,
  type Read,
  type RfcFacts,
} from './planning';
import { keepLinks, sameLink } from './planning-links';

/** An edit the flow refuses, in words for the owner. */
export class PlanEditError extends Error {
  override readonly name = 'PlanEditError';
}

/** `text` cut to `max` characters, an ellipsis marking the cut. */
export const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

const clipStatus = (status: string | null): string | null =>
  status === null ? null : clip(status, PLAN_LIMITS.status);

/** A PRD read as a project file keeps it: its status cut to length, empty or over-long links dropped. */
export const cleanPrd = (facts: PrdFacts): PrdFacts => ({
  ...facts,
  status: clipStatus(facts.status),
  rfcLinks: keepLinks(facts.rfcLinks),
  designLinks: keepLinks(facts.designLinks),
});

/** An RFC read as a project file keeps it. */
export const cleanRfc = (facts: RfcFacts): RfcFacts => ({
  ...facts,
  status: clipStatus(facts.status),
  links: keepLinks(facts.links),
});

/** An epic read as a project file keeps it. */
export const cleanEpic = (facts: EpicFacts): EpicFacts => ({
  ...facts,
  status: clip(facts.status, PLAN_LIMITS.status),
  links: keepLinks(facts.links),
  children: facts.children.map((ticket) => ({ ...ticket, status: clip(ticket.status, PLAN_LIMITS.status) })),
});

const escape = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const NEGATIONS = new Set(['not', 'no', 'pending', 'awaiting']);

/** Whether the text before a match ends in a negation: one of the last two words of its clause. */
function negated(before: string): boolean {
  const clause = before.split(/[,.;:()/|[\]–—]/).at(-1) ?? '';
  const words = clause.toLowerCase().match(/[a-z']+/g) ?? [];
  return words.slice(-2).some((word) => NEGATIONS.has(word));
}

/**
 * Whether `text` holds one of `words` as a whole word or phrase, ignoring case, and not just after a negation: "Not
 * final" and "Draft (not complete)" hold no approval.
 */
export function matchesWord(text: string, words: readonly string[]): boolean {
  return words.some((word) => {
    const w = word.trim();
    if (w === '') return false;
    // \b only works next to word characters; `[QA]` starts and ends with brackets.
    const start = /^\w/.test(w) ? '\\b' : '';
    const end = /\w$/.test(w) ? '\\b' : '';
    const pattern = new RegExp(`${start}${escape(w)}${end}`, 'gi');
    return [...text.matchAll(pattern)].some((match) => !negated(text.slice(0, match.index)));
  });
}

/**
 * The state a document's status names by its match words: blocked, approved, draft. Words of two or more states (an
 * unfilled template such as "Draft / In review / Approved") name none: `template`.
 */
function statusState(status: string, w: (key: string) => string[]): PlanState | 'template' | null {
  const named = new Set<PlanState>();
  if (matchesWord(status, w('blocked'))) named.add('blocked');
  if (matchesWord(status, w('approved'))) named.add('completed');
  if (matchesWord(status, w('draft'))) named.add('in-progress');
  if (named.size > 1) return 'template';
  return named.values().next().value ?? null;
}

/** Whether a Jira status is one of `words`, ignoring case and spacing. */
const isOneOf = (status: string, words: readonly string[]): boolean => {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return words.some((word) => norm(word) === norm(status) && word.trim() !== '');
};

interface Detection {
  /** Null: the detector cannot tell now (not read yet, or the read failed); the last detection stays. */
  state: PlanState | null;
  why: string;
}

const found = (state: PlanState, why: string): Detection => ({ state, why });
const unknown = (why: string): Detection => ({ state: null, why });

/** The read's facts, or why there are none. */
function facts<T>(read: Read<T>, what: string): { value: T } | Detection {
  if (read.status === 'unread') return unknown('Not read yet.');
  if (read.status === 'error') return unknown(`Couldn't read the ${what}: ${read.message}`);
  return { value: read.value };
}

const isFacts = <T>(result: { value: T } | Detection): result is { value: T } => 'value' in result;

/** A QA ticket: labelled or summary-prefixed. A status alone never makes one (a dev ticket passes through In QA). */
function isQaTicket(ticket: EpicTicket, words: Record<string, string[]>): boolean {
  const labels = words['labels'] ?? [];
  const prefixes = (words['prefixes'] ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean);
  const summary = ticket.summary.trim().toLowerCase();
  return ticket.labels.some((label) => isOneOf(label, labels)) || prefixes.some((prefix) => summary.startsWith(prefix));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What one node's detector finds. `stateOf` gives another node's shown state, for after-node. */
function detect(node: PlanNode, project: PlanProject, stateOf: (nodeId: string) => PlanState | null): Detection {
  const w = (key: string) => nodeWords(node, key);
  const { links, epicKey, reads } = project;
  switch (node.detector) {
    case 'manual': {
      const initial = node.initial ?? 'not-started';
      return found(initial, `Set by hand only; it starts ${PLAN_STATE_LABEL[initial]}.`);
    }
    case 'link-present': {
      const kind = node.link ?? 'design';
      const present = kind === 'design' ? links.design.length > 0 : links[kind] !== null;
      const label = kind === 'design' ? 'design link' : `${kind.toUpperCase()} link`;
      return present ? found('in-progress', `There is a ${label}.`) : found('not-started', `No ${label} yet.`);
    }
    case 'prd-status': {
      if (!links.prd) return found('blocked', 'No PRD link.');
      const prd = facts(reads.prd, 'PRD');
      if (!isFacts(prd)) return prd;
      const status = prd.value.status;
      if (status === null) return found('not-started', 'The PRD has no status yet.');
      const named = statusState(status, w);
      if (named === 'template') {
        return found('not-started', `The PRD's status reads "${status}", which looks unfilled: no status yet.`);
      }
      return found(named ?? 'in-progress', `The PRD's status reads "${status}".`);
    }
    case 'rfc-status': {
      if (!links.rfc) return found('not-started', 'No RFC link.');
      const rfc = facts(reads.rfc, 'RFC');
      if (!isFacts(rfc)) return rfc;
      const status = rfc.value.status;
      if (status === null) return found('in-progress', 'The RFC has no status: written, not approved.');
      const named = statusState(status, w);
      if (named === 'template') {
        return found('in-progress', `The RFC's status reads "${status}", which looks unfilled: written, not approved.`);
      }
      return found(named ?? 'in-progress', `The RFC's status reads "${status}".`);
    }
    case 'epic-status': {
      if (!epicKey) return found('not-started', 'No epic.');
      const epic = facts(reads.epic, 'epic');
      if (!isFacts(epic)) return epic;
      const { status, category, flagged, key } = epic.value;
      const says = `${key} is ${status || 'without a status'}${flagged ? ', flagged' : ''}.`;
      if (category === 'done' || isOneOf(status, w('done'))) return found('completed', says);
      if (flagged) return found('blocked', says);
      if (category === 'indeterminate' || isOneOf(status, w('progress'))) return found('in-progress', says);
      return found('not-started', says);
    }
    case 'qa-tickets': {
      if (!epicKey) return found('not-started', 'No epic.');
      const epic = facts(reads.epic, 'epic');
      if (!isFacts(epic)) return epic;
      const qa = epic.value.children.filter((ticket) => isQaTicket(ticket, node.words));
      if (qa.length === 0) return found('blocked', `${epic.value.key} has no QA ticket.`);
      const done = qa.filter((ticket) => ticket.category === 'done').length;
      const counts = `${done} of ${plural(qa.length, 'QA ticket')} done.`;
      if (done === qa.length) return found('completed', counts);
      const started = qa.some(
        (ticket) =>
          ticket.category === 'indeterminate' || ticket.category === 'done' || isOneOf(ticket.status, w('statuses')),
      );
      return found(started ? 'in-progress' : 'not-started', counts);
    }
    case 'epic-released': {
      if (!epicKey) return found('not-started', 'No epic.');
      const epic = facts(reads.epic, 'epic');
      if (!isFacts(epic)) return epic;
      const { status, category, key } = epic.value;
      const released = category === 'done' || isOneOf(status, w('release'));
      return found(released ? 'completed' : 'not-started', `${key} is ${status || 'without a status'}.`);
    }
    case 'after-node': {
      const after = node.after ? project.nodes.find((n) => n.id === node.after) : undefined;
      if (!after) return found('not-started', 'Pick the node it follows.');
      const state = stateOf(after.id);
      return state === 'completed'
        ? found('in-progress', `${after.label} is Completed.`)
        : found('not-started', `Starts once ${after.label} is Completed.`);
    }
  }
}

/**
 * Works out every node's state again from the project's links and last reads: the hand-set state, else the detection
 * (the last one when the detector cannot tell now), else Not Started. A node whose shown state changes takes `now` as
 * the date it entered it; one that keeps its state keeps its date.
 */
export function applyDetection(project: PlanProject, now: IsoDate): PlanProject {
  const status: Record<string, NodeStatus> = {};
  const visiting = new Set<string>();
  const resolve = (nodeId: string): PlanState | null => {
    const done = status[nodeId];
    if (done) return done.state;
    const node = project.nodes.find((n) => n.id === nodeId);
    if (!node || visiting.has(nodeId)) return null;
    visiting.add(nodeId);
    const before = project.status[nodeId];
    const detection = detect(node, project, resolve);
    const detected = detection.state ?? before?.detected ?? null;
    const manual = before?.manual ?? null;
    const state = manual ?? detected ?? 'not-started';
    const since = before && before.state === state ? before.since : now;
    status[nodeId] = { state, since, detected, manual, why: clip(detection.why, PLAN_LIMITS.why) };
    visiting.delete(nodeId);
    return state;
  };
  for (const node of project.nodes) resolve(node.id);
  return { ...project, status };
}

/** A project with the default flow, worked out once. */
export function newProject(input: {
  id: string;
  title: string;
  epicKey: string | null;
  links: PlanLinks;
  now: IsoDate;
}): PlanProject {
  const project: PlanProject = {
    version: 1,
    id: input.id,
    title: input.title,
    epicKey: input.epicKey,
    links: { prd: input.links.prd, rfc: input.links.rfc, design: [...input.links.design] },
    nodes: DEFAULT_FLOW.nodes.map((node) => ({ ...node, words: defaultWords(node.detector) })),
    edges: DEFAULT_FLOW.edges.map((edge) => ({ ...edge })),
    status: {},
    reads: structuredClone(UNREAD),
    dismissed: [],
    createdAt: input.now,
    updatedAt: input.now,
  };
  return applyDetection(project, input.now);
}

/** Whether an arrow `from` -> `to` would close a loop: `to` already leads to `from`. */
export function wouldCycle(edges: readonly PlanEdge[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length > 0) {
    const at = stack.pop()!;
    if (at === from) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const edge of edges) if (edge.from === at) stack.push(edge.to);
  }
  return false;
}

const MAX_LABEL = 60;

function cleanLabel(label: string): string {
  const clean = label.trim().replace(/\s+/g, ' ');
  if (clean === '') throw new PlanEditError('Give the node a name.');
  if (clean.length > MAX_LABEL) throw new PlanEditError(`Keep the name under ${MAX_LABEL} characters.`);
  return clean;
}

/** Trimmed, distinct ignoring case, blanks dropped. */
function cleanWords(words: readonly string[]): string[] {
  const out: string[] = [];
  for (const word of words) {
    const w = word.trim();
    if (w !== '' && !out.some((kept) => kept.toLowerCase() === w.toLowerCase())) out.push(w);
  }
  return out;
}

/** `security_review`, or `security_review_2` when taken. */
function newNodeId(label: string, nodes: readonly PlanNode[]): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'node';
  const taken = new Set(nodes.map((n) => n.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

function nodeOf(project: PlanProject, nodeId: string): PlanNode {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw new PlanEditError('That node is no longer on the board.');
  return node;
}

const replaceNode = (project: PlanProject, nodeId: string, change: (node: PlanNode) => PlanNode): PlanProject => ({
  ...project,
  nodes: project.nodes.map((node) => (node.id === nodeId ? change(node) : node)),
});

const linksChanged = (a: string | null, b: string | null): boolean =>
  a === null || b === null ? a !== b : !sameLink(a, b);

/** The project after one edit, its states worked out again. Throws PlanEditError for an edit the flow refuses. */
export function applyEdit(project: PlanProject, edit: PlanEdit, now: IsoDate): PlanProject {
  return applyDetection({ ...changed(project, edit), updatedAt: now }, now);
}

function changed(project: PlanProject, edit: PlanEdit): PlanProject {
  switch (edit.type) {
    case 'set-state': {
      nodeOf(project, edit.nodeId);
      const before = project.status[edit.nodeId];
      const status = {
        ...project.status,
        [edit.nodeId]: {
          state: before?.state ?? 'not-started',
          since: before?.since ?? project.updatedAt,
          detected: before?.detected ?? null,
          why: before?.why ?? '',
          manual: edit.state,
        },
      };
      return { ...project, status };
    }
    case 'add-node': {
      const label = cleanLabel(edit.label);
      const node: PlanNode = {
        id: newNodeId(label, project.nodes),
        label,
        x: Math.round(edit.x),
        y: Math.round(edit.y),
        detector: 'manual',
        words: {},
        initial: 'not-started',
      };
      return { ...project, nodes: [...project.nodes, node] };
    }
    case 'rename-node': {
      nodeOf(project, edit.nodeId);
      const label = cleanLabel(edit.label);
      return replaceNode(project, edit.nodeId, (node) => ({ ...node, label }));
    }
    case 'delete-node': {
      nodeOf(project, edit.nodeId);
      const { [edit.nodeId]: _gone, ...status } = project.status;
      return {
        ...project,
        nodes: project.nodes
          .filter((node) => node.id !== edit.nodeId)
          .map((node) => (node.after === edit.nodeId ? { ...node, after: null } : node)),
        edges: project.edges.filter((e) => e.from !== edit.nodeId && e.to !== edit.nodeId),
        status,
      };
    }
    case 'move-node': {
      nodeOf(project, edit.nodeId);
      return replaceNode(project, edit.nodeId, (node) => ({ ...node, x: Math.round(edit.x), y: Math.round(edit.y) }));
    }
    case 'add-edge': {
      const from = nodeOf(project, edit.from);
      const to = nodeOf(project, edit.to);
      if (from.id === to.id) throw new PlanEditError('An arrow cannot start and end at the same node.');
      if (project.edges.some((e) => e.from === from.id && e.to === to.id)) {
        throw new PlanEditError(`The arrow from ${from.label} to ${to.label} is already there.`);
      }
      if (wouldCycle(project.edges, from.id, to.id)) {
        throw new PlanEditError(
          `An arrow from ${from.label} to ${to.label} would make a loop: ${to.label} already leads to ${from.label}.`,
        );
      }
      return { ...project, edges: [...project.edges, { from: from.id, to: to.id }] };
    }
    case 'delete-edge':
      return { ...project, edges: project.edges.filter((e) => !(e.from === edit.from && e.to === edit.to)) };
    case 'set-detector': {
      nodeOf(project, edit.nodeId);
      // The old detector's finding says nothing about the new one: until it can tell, there is none.
      const before = project.status[edit.nodeId];
      const status = before ? { ...project.status, [edit.nodeId]: { ...before, detected: null } } : project.status;
      return replaceNode({ ...project, status }, edit.nodeId, (node) => {
        const next: PlanNode = {
          id: node.id,
          label: node.label,
          x: node.x,
          y: node.y,
          detector: edit.detector,
          words: defaultWords(edit.detector),
        };
        if (edit.detector === 'after-node') next.after = null;
        if (edit.detector === 'link-present') next.link = 'design';
        if (edit.detector === 'manual') next.initial = 'not-started';
        return next;
      });
    }
    case 'set-words': {
      const node = nodeOf(project, edit.nodeId);
      if (!DETECTOR_INFO[node.detector].words.some((list) => list.key === edit.key)) {
        throw new PlanEditError(`${DETECTOR_INFO[node.detector].label} has no list called ${edit.key}.`);
      }
      return replaceNode(project, edit.nodeId, (n) => ({
        ...n,
        words: { ...n.words, [edit.key]: cleanWords(edit.words) },
      }));
    }
    case 'set-after': {
      const node = nodeOf(project, edit.nodeId);
      if (node.detector !== 'after-node') throw new PlanEditError(`${node.label} does not follow another node.`);
      if (edit.after !== null) {
        nodeOf(project, edit.after);
        if (edit.after === node.id) throw new PlanEditError('A node cannot follow itself.');
      }
      return replaceNode(project, edit.nodeId, (n) => ({ ...n, after: edit.after }));
    }
    case 'set-link-kind': {
      const node = nodeOf(project, edit.nodeId);
      if (node.detector !== 'link-present') throw new PlanEditError(`${node.label} does not look for a link.`);
      return replaceNode(project, edit.nodeId, (n) => ({ ...n, link: edit.link }));
    }
    case 'set-title': {
      const title = edit.title.trim().replace(/\s+/g, ' ');
      if (title === '') throw new PlanEditError('Give the project a title.');
      return { ...project, title };
    }
    case 'set-links': {
      const { links } = edit;
      const reads = { ...project.reads };
      if (linksChanged(project.links.prd, links.prd)) reads.prd = { status: 'unread' };
      if (linksChanged(project.links.rfc, links.rfc)) reads.rfc = { status: 'unread' };
      const design: string[] = [];
      for (const url of links.design) if (!design.some((kept) => sameLink(kept, url))) design.push(url.trim());
      return { ...project, links: { prd: links.prd?.trim() || null, rfc: links.rfc?.trim() || null, design }, reads };
    }
    case 'set-epic': {
      if (edit.epicKey === project.epicKey) return project;
      return { ...project, epicKey: edit.epicKey, reads: { ...project.reads, epic: { status: 'unread' } } };
    }
    case 'dismiss':
      return project.dismissed.some((url) => sameLink(url, edit.url))
        ? project
        : { ...project, dismissed: [...project.dismissed, edit.url] };
  }
}
