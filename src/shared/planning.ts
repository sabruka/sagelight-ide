// Planning: one project per feature, its flow from Feature Pitch to Maintenance as a DAG of nodes. Plain data only: a
// project crosses IPC and is the JSON file on disk.

import type { IsoDate } from './domain';

/** The only states a node can be in. Not Needed is only ever set by hand, after the owner confirms. */
export const PLAN_STATES = ['not-started', 'in-progress', 'blocked', 'completed', 'not-needed'] as const;
export type PlanState = (typeof PLAN_STATES)[number];

export const PLAN_STATE_LABEL: Readonly<Record<PlanState, string>> = {
  'not-started': 'Not Started',
  'in-progress': 'In Progress',
  blocked: 'Blocked',
  completed: 'Completed',
  'not-needed': 'Not Needed',
};

/** How a node finds its own state. Each node has exactly one. */
export const DETECTORS = [
  'prd-status',
  'link-present',
  'rfc-status',
  'epic-status',
  'qa-tickets',
  'epic-released',
  'after-node',
  'manual',
] as const;
export type Detector = (typeof DETECTORS)[number];

/** The links a project keeps: one PRD, one RFC, any number of design or prototype links. */
export const LINK_KINDS = ['prd', 'rfc', 'design'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const LINK_KIND_LABEL: Readonly<Record<LinkKind, string>> = {
  prd: 'PRD',
  rfc: 'RFC',
  design: 'Design',
};

export interface WordList {
  key: string;
  label: string;
}

export interface DetectorInfo {
  label: string;
  /** One line on what it reads and how it decides. */
  description: string;
  /** The match-word lists the owner may edit, in order; none for detectors that match nothing. */
  words: readonly WordList[];
}

export const DETECTOR_INFO: Readonly<Record<Detector, DetectorInfo>> = {
  'prd-status': {
    label: 'PRD status',
    description:
      "Reads the PRD's status. No link: Blocked. No status: Not Started. Approved words: Completed. Blocked words: Blocked. Draft words or any other status: In Progress. A word after not, no, pending or awaiting does not count; a status with words of two states (an unfilled template) counts as none.",
    words: [
      { key: 'approved', label: 'Approved words' },
      { key: 'draft', label: 'Draft words' },
      { key: 'blocked', label: 'Blocked words' },
    ],
  },
  'link-present': {
    label: 'Link present',
    description:
      'In Progress while the project has a link of this kind, else Not Started. Never opens the link. The hosts decide which links found in documents count as design links.',
    words: [{ key: 'hosts', label: 'Design hosts' }],
  },
  'rfc-status': {
    label: 'RFC status',
    description:
      "Reads the RFC page's status. No link: Not Started. Approved words: Completed. Blocked words: Blocked. Draft words or any other status: In Progress. A word after not, no, pending or awaiting does not count; a status with words of two states (an unfilled template) counts as none.",
    words: [
      { key: 'approved', label: 'Approved words' },
      { key: 'draft', label: 'Draft words' },
      { key: 'blocked', label: 'Blocked words' },
    ],
  },
  'epic-status': {
    label: 'Epic status',
    description:
      'Reads the epic. To Do: Not Started. In Progress or a progress status: In Progress. Done or a done status: Completed. Flagged: Blocked. No epic: Not Started.',
    words: [
      { key: 'done', label: 'Done statuses' },
      { key: 'progress', label: 'Progress statuses' },
    ],
  },
  'qa-tickets': {
    label: 'QA tickets',
    description:
      "Reads the epic's QA tickets: those labelled or with a summary prefix. None: Blocked. All done: Completed. Any started (In Progress, or in a QA status): In Progress. No epic: Not Started.",
    words: [
      { key: 'labels', label: 'QA labels' },
      { key: 'prefixes', label: 'QA summary prefixes' },
      { key: 'statuses', label: 'QA statuses (started)' },
    ],
  },
  'epic-released': {
    label: 'Epic released',
    description: 'Completed when the epic is Done or in a release status, else Not Started.',
    words: [{ key: 'release', label: 'Release statuses' }],
  },
  'after-node': {
    label: 'After node',
    description: 'In Progress once the node it follows is Completed, else Not Started.',
    words: [],
  },
  manual: {
    label: 'Manual',
    description: 'Never detected: it stays where it starts until you set it.',
    words: [],
  },
};

/** The match words a new node of each detector starts with (the owner's defaults). */
export const DEFAULT_WORDS: Readonly<Record<Detector, Readonly<Record<string, readonly string[]>>>> = {
  'prd-status': {
    approved: ['approved', 'final', 'signed off', 'ready for dev', 'locked', 'complete', 'shipped'],
    draft: ['draft', 'wip', 'work in progress', 'in progress', 'in review', 'proposed', 'exploring'],
    blocked: ['blocked', 'on hold', 'parked', 'superseded', 'abandoned'],
  },
  'link-present': { hosts: ['figma.com', 'sketch.com', 'zeplin.io', 'abstract.com', 'vercel.app'] },
  'rfc-status': {
    approved: ['approved', 'accepted', 'final', 'signed off', 'ratified', 'implemented', 'complete'],
    draft: ['draft', 'wip', 'work in progress', 'in progress', 'in review', 'proposed', 'exploring'],
    blocked: ['blocked', 'on hold', 'paused', 'superseded', 'abandoned', 'parked'],
  },
  'epic-status': {
    done: ['Done', "Won't Do", 'Cancelled', 'Closed'],
    progress: ['In Progress', 'In Review'],
  },
  'qa-tickets': {
    labels: ['QA'],
    prefixes: ['[QA]', 'QA:'],
    statuses: ['In QA', 'QA', 'Testing', 'In Test', 'Ready for QA', 'Verification'],
  },
  'epic-released': { release: ['Released', 'Deployed', 'Shipped', 'Launched', 'Live', 'Rolled Out'] },
  'after-node': {},
  manual: {},
};

export interface PlanNode {
  id: string;
  label: string;
  /** Where it sits on the board, in board units. */
  x: number;
  y: number;
  detector: Detector;
  /** The detector's match-word lists, by `DETECTOR_INFO[detector].words[].key`. */
  words: Record<string, string[]>;
  /** after-node: the node whose completion starts this one; null until picked. */
  after?: string | null;
  /** link-present: the kind of link it looks for. */
  link?: LinkKind;
  /** manual: the state it starts in, and goes back to on Back to detected. */
  initial?: PlanState;
}

export interface PlanEdge {
  from: string;
  to: string;
}

export interface NodeStatus {
  /** What the board shows: the hand-set state, else the detected one. */
  state: PlanState;
  /** When the node entered `state`. A refresh that finds the same state keeps it. */
  since: IsoDate;
  /** What its detector last found; null until it could tell. */
  detected: PlanState | null;
  /** Set by hand; beats detection until Back to detected. */
  manual: PlanState | null;
  /** Why the detector decided as it did, in one line. */
  why: string;
}

export interface PlanLinks {
  prd: string | null;
  rfc: string | null;
  design: string[];
}

/** One source's last read: never read, what it said, or why it could not be read (the state then stays). */
export type Read<T> =
  { status: 'unread' } | { status: 'ok'; at: IsoDate; value: T } | { status: 'error'; at: IsoDate; message: string };

export type StatusCategory = 'new' | 'indeterminate' | 'done';

export interface PrdFacts {
  title: string | null;
  /** The Document status or Status row, else a `status:` line; null when the PRD has none. */
  status: string | null;
  /** The epic the PRD links, when it links one. */
  epicKey: string | null;
  /** The Jira project the PRD names, for a new epic. */
  jiraProject: string | null;
  rfcLinks: string[];
  designLinks: string[];
}

export interface RfcFacts {
  title: string;
  status: string | null;
  /** Every link on the page. */
  links: string[];
}

export interface EpicTicket {
  key: string;
  summary: string;
  status: string;
  category: StatusCategory | null;
  labels: string[];
}

export interface EpicFacts {
  key: string;
  summary: string;
  status: string;
  category: StatusCategory | null;
  flagged: boolean;
  /** Links in its description. */
  links: string[];
  children: EpicTicket[];
}

export interface PlanReads {
  prd: Read<PrdFacts>;
  rfc: Read<RfcFacts>;
  epic: Read<EpicFacts>;
}

export const UNREAD: PlanReads = { prd: { status: 'unread' }, rfc: { status: 'unread' }, epic: { status: 'unread' } };

export interface PlanProject {
  version: 1;
  id: string;
  title: string;
  epicKey: string | null;
  links: PlanLinks;
  nodes: PlanNode[];
  edges: PlanEdge[];
  status: Record<string, NodeStatus>;
  reads: PlanReads;
  /** Links found in the documents that the owner turned down, so they are not suggested again. */
  dismissed: string[];
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface PlanProjectSummary {
  id: string;
  title: string;
  epicKey: string | null;
  fileName: string;
}

/**
 * `all` (↻) reads every source. `free` (opening, the 5-minute timer, a new link or epic) reads the PRD, a Claude run,
 * only when it is unread or its last good read is 30 minutes old.
 */
export type PlanRefresh = 'all' | 'free';

export interface PlanProjectView {
  project: PlanProject;
  /** `<EPIC>_<snake_case_title>.json` in the planning folder. */
  fileName: string;
}

/** A link a document points at that the project does not have yet. */
export interface PlanSuggestion {
  kind: LinkKind;
  url: string;
  from: 'prd' | 'rfc' | 'epic';
}

export interface EpicMatch {
  key: string;
  summary: string;
}

/** What starting a project from one link found. */
export interface PlanDiscovery {
  start: 'epic' | 'prd' | 'rfc' | 'design';
  /** A suggested title; '' when nothing named one. */
  title: string;
  /** The epic the link is, or that the PRD links. */
  epic: EpicMatch | null;
  epicFrom: 'link' | 'prd' | null;
  /** Epics Jira found by the title, when nothing linked one. */
  matches: EpicMatch[];
  /** A new epic to offer when nothing linked one: both editable before anything is created. */
  proposal: { summary: string; projectKey: string } | null;
  /** The start link, in its slot. */
  links: PlanLinks;
  /** Links the documents point at; the owner accepts each. */
  suggestions: PlanSuggestion[];
  /** What could not be read, in a line each. */
  notes: string[];
}

export interface PlanCreateInput {
  title: string;
  epicKey: string | null;
  links: PlanLinks;
}

/** Every change to a project, one at a time. Each returns the project with its states worked out again. */
export type PlanEdit =
  | { type: 'set-state'; nodeId: string; state: PlanState | null }
  | { type: 'add-node'; label: string; x: number; y: number }
  | { type: 'rename-node'; nodeId: string; label: string }
  | { type: 'delete-node'; nodeId: string }
  | { type: 'move-node'; nodeId: string; x: number; y: number }
  | { type: 'add-edge'; from: string; to: string }
  | { type: 'delete-edge'; from: string; to: string }
  | { type: 'set-detector'; nodeId: string; detector: Detector }
  | { type: 'set-words'; nodeId: string; key: string; words: string[] }
  | { type: 'set-after'; nodeId: string; after: string | null }
  | { type: 'set-link-kind'; nodeId: string; link: LinkKind }
  | { type: 'set-title'; title: string }
  | { type: 'set-links'; links: PlanLinks }
  | { type: 'set-epic'; epicKey: string | null }
  | { type: 'dismiss'; url: string };

/** The default flow, from the earlier Pitch to Maintenance board. */
export const DEFAULT_FLOW: { nodes: readonly Omit<PlanNode, 'words'>[]; edges: readonly PlanEdge[] } = {
  nodes: [
    { id: 'pitch', label: 'Feature Pitch', x: 78, y: 190, detector: 'manual', initial: 'completed' },
    { id: 'prd', label: 'Plan / PRD', x: 238, y: 190, detector: 'prd-status' },
    { id: 'design', label: 'Design', x: 476, y: 300, detector: 'link-present', link: 'design' },
    { id: 'rfc', label: 'Technical Design / RFC', x: 476, y: 100, detector: 'rfc-status' },
    { id: 'dev', label: 'Development', x: 742, y: 190, detector: 'epic-status' },
    { id: 'qa', label: 'Testing / QA', x: 902, y: 190, detector: 'qa-tickets' },
    { id: 'release', label: 'Release', x: 1062, y: 190, detector: 'epic-released' },
    { id: 'maint', label: 'Maintenance', x: 1222, y: 190, detector: 'after-node', after: 'release' },
  ],
  edges: [
    { from: 'pitch', to: 'prd' },
    { from: 'prd', to: 'design' },
    { from: 'prd', to: 'rfc' },
    { from: 'design', to: 'rfc' },
    { from: 'rfc', to: 'dev' },
    { from: 'dev', to: 'qa' },
    { from: 'qa', to: 'release' },
    { from: 'release', to: 'maint' },
  ],
};

/** A node's match-word list; its detector's default when the file predates the list. */
export const nodeWords = (node: Pick<PlanNode, 'detector' | 'words'>, key: string): string[] =>
  node.words[key] ?? [...(DEFAULT_WORDS[node.detector][key] ?? [])];

/** A copy of the detector's default match words. */
export const defaultWords = (detector: Detector): Record<string, string[]> =>
  Object.fromEntries(Object.entries(DEFAULT_WORDS[detector]).map(([key, words]) => [key, [...words]]));

/** The longest text a project file keeps: longer is cut (or, for a link, dropped) before it is saved. */
export const PLAN_LIMITS = { url: 2000, message: 2000, why: 2000, status: 500 } as const;

/** A Jira issue key, such as GG-1305. */
export const EPIC_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
