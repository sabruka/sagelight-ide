// The Factory's scene: the owner's work items at the step of the team's flow each has reached, what its pets are doing
// there and what they work on. A work item is a Jira ticket with the PRs naming its key, a PR alone, or a Slack message.
// Pure, so the rules are tested without the view.

import type { IntakeEntry, IntakeItem, ItemId, OpenSessions, WorkspaceSpace } from '@shared/domain';
import { FACTORY_STEPS, type FactoryStep } from '@shared/factory';
import { jiraKeysOf, projectsOf } from '@shared/jira-keys';
import { ideStatusOf, type IdeStatus } from '@shared/statuses';
import { heldBySomeoneElse, ticketStarted } from '@shared/tickets';
import type { ObjectLook } from '../pet/figures';

export const STEP_NAMES: Readonly<Record<FactoryStep, string>> = {
  awaiting: 'Intake',
  development: 'In Development',
  review: 'In Review',
  qa: 'In QA',
  shipped: 'Shipped',
};

/**
 * `carrying`: an agent works on it, moving it on to the next step. `playing`: a session is open on it, but no agent is
 * working. `waiting-on-others`: someone other than the owner holds it up. `idle`: the owner's, with no session open.
 */
export type WorkerActivity = 'carrying' | 'playing' | 'waiting-on-others' | 'idle';

/** How many pets a task has: none for a package, else 1 to 3. */
export type Crew = 0 | 1 | 2 | 3;

export interface FactoryTask {
  /** The Jira key; else the PR's external id, or the Slack message's item id. */
  key: string;
  /** What the task is called where it shows: its key, or "Slack" for a message, whose key means nothing to the owner. */
  name: string;
  title: string;
  /** The ticket's status in Jira, or the PR's state when there is no ticket; null for a Slack message. */
  status: string | null;
  step: FactoryStep;
  /** The hue, in degrees, its pet is dressed in. */
  hue: number;
  /** Null: no pet. Nobody has picked the task up, or it shipped. */
  worker: WorkerActivity | null;
  /**
   * Its pets: a carrying crew of 1 to 3, picked from its key and at least one per agent working on it; a playing pair,
   * one on each side of its object; one idling by it; none while it has no worker.
   */
  crew: Crew;
  /** What its pets work on here: its kind's look at this step. A package when Sagelight cannot tell its kind. */
  object: ObjectLook;
  /** What its carrying crew takes to the next area and leaves there: its look at that step. Null unless carrying. */
  carried: ObjectLook | null;
  /** Its Intake entries, each with its own actions: the ticket first, then its PRs; or the Slack message. */
  members: readonly IntakeEntry[];
}

/** Each step's tasks, in Intake's order. */
export type FactoryScene = Readonly<Record<FactoryStep, readonly FactoryTask[]>>;

export interface FactoryInput {
  entries: readonly IntakeEntry[];
  /** The Workspace's Spaces, each with the item it was opened for and what its Claude is doing. */
  spaces: readonly WorkspaceSpace[];
  /** The sessions open on each item; iTerm and Herdr say no more than that. */
  sessions: OpenSessions;
}

const STEP_OF_STATUS: Readonly<Record<IdeStatus, FactoryStep | null>> = {
  'to-do': 'awaiting',
  selected: 'awaiting',
  'in-progress': 'development',
  'in-qa': 'qa',
  'in-review': 'review',
  done: 'shipped',
  'wont-do': null,
  icebox: null,
};

/** For a status Sagelight has no meaning for: Jira's own category for it. */
const STEP_OF_CATEGORY: Readonly<Record<string, FactoryStep>> = {
  'to-do': 'awaiting',
  'in-progress': 'development',
  done: 'shipped',
};

/** A ticket and its PRs, or PRs naming the same key without their ticket, or a PR naming none. */
interface Work {
  kind: 'work';
  key: string;
  ticket: IntakeEntry | null;
  prs: IntakeEntry[];
}

interface Message {
  kind: 'message';
  key: string;
  entry: IntakeEntry;
}

type Task = Work | Message;

/** What agents are doing on a task: how many work on it, and whether any session is open on it, working or not. */
interface Agents {
  working: number;
  open: boolean;
}

/** What a work item is, for the look of what its pets work on: a bug, any other ticket, or nothing Sagelight can tell. */
type Kind = 'bug' | 'task' | null;

/** A Jira issue type that is a bug. */
const BUG_TYPE = /\b(bug|defect)s?\b/i;

/** Each kind's look at each stage: a task is built from materials into a box that ends up shiny; a bug heals. */
const LOOKS: Readonly<Record<Exclude<Kind, null>, readonly [ObjectLook, ObjectLook, ObjectLook]>> = {
  task: ['materials', 'box', 'shiny-box'],
  bug: ['sick', 'resting', 'happy'],
};

/**
 * Each area's stage, by its place in the flow rather than its name: the first two areas (Intake, In Development) are
 * the first stage, the third (In Review) the second, and the last two (In QA, Shipped) the third.
 */
const STAGES = [0, 0, 1, 2, 2] as const;

const lookAt = (kind: Kind, step: FactoryStep): ObjectLook =>
  kind === null ? 'package' : LOOKS[kind][STAGES[FACTORY_STEPS.indexOf(step)]!];

/** The area after `step`; null after the last. */
const nextOf = (step: FactoryStep): FactoryStep | null => FACTORY_STEPS[FACTORY_STEPS.indexOf(step) + 1] ?? null;

export function factoryScene({ entries, spaces, sessions }: FactoryInput): FactoryScene {
  const scene: Record<FactoryStep, FactoryTask[]> = {
    awaiting: [],
    development: [],
    qa: [],
    review: [],
    shipped: [],
  };
  const shown = entries.filter((entry) => entry.visibility.state === 'active');
  for (const task of tasksOf(shown, projectsOf(entries.map((entry) => entry.item)))) {
    const members = task.kind === 'message' ? [task.entry] : [...(task.ticket ? [task.ticket] : []), ...task.prs];
    const items = members.map((member) => member.item);
    const agents = agentsOn(items, spaces, sessions);
    const step = stepOf(task, agents);
    if (step === null) continue;
    const worker = workerOf(step, agents, task.kind === 'work' && waitsOnOthers(task, step));
    const kind = kindOf(task);
    const next = nextOf(step);
    scene[step].push({
      key: task.key,
      name: task.kind === 'message' ? 'Slack' : task.key,
      title: items[0]!.title,
      status: task.kind === 'message' ? null : statusOf(task),
      step,
      hue: hueOf(task.key),
      worker,
      crew: crewOf(task.key, worker, agents.working),
      object: lookAt(kind, step),
      carried: worker === 'carrying' && next !== null ? lookAt(kind, next) : null,
      members,
    });
  }
  return scene;
}

/**
 * Tickets and PRs gathered by Jira key, and each Slack message alone, in the order their first member comes. A PR joins
 * the first ticket it names that is in the list. Alerts and GitHub issues are not work items.
 */
function tasksOf(entries: readonly IntakeEntry[], projects: ReadonlySet<string>): Task[] {
  const tickets = new Set(
    entries.filter(({ item }) => item.kind === 'jira').map(({ item }) => jiraKeysOf(item, projects)[0]!),
  );
  const tasks = new Map<string, Task>();
  for (const entry of entries) {
    const { item } = entry;
    if (item.kind === 'slack') tasks.set(item.id, { kind: 'message', key: item.id, entry });
    if (item.kind !== 'jira' && item.kind !== 'github-pr') continue;
    const keys = jiraKeysOf(item, projects);
    const key = keys.find((named) => tickets.has(named)) ?? keys[0] ?? item.externalId;
    const found = tasks.get(key);
    const work: Work = found?.kind === 'work' ? found : { kind: 'work', key, ticket: null, prs: [] };
    if (item.kind === 'jira') work.ticket = entry;
    else work.prs.push(entry);
    tasks.set(key, work);
  }
  return [...tasks.values()];
}

/** Where the task stands; null for a ticket that left the flow (Won't Do, Icebox). */
function stepOf(task: Task, agents: Agents): FactoryStep | null {
  if (task.kind === 'message') {
    const { pin, addedAt } = task.entry;
    return (pin?.pinned ?? addedAt !== null) || agents.open ? 'development' : 'awaiting';
  }
  const ticket = task.ticket?.item ?? null;
  const prs = task.prs.map((pr) => pr.item);
  if (ticket === null) return prs.every((pr) => mine(pr) && pr.metadata.draft === true) ? 'development' : 'review';
  const status = ideStatusOf(ticket);
  if (status !== null) return STEP_OF_STATUS[status];
  const category = ticket.metadata.statusCategory;
  if (typeof category === 'string' && category in STEP_OF_CATEGORY) return STEP_OF_CATEGORY[category]!;
  return ticketStarted(ticket) ? 'development' : 'awaiting';
}

/** A session open on the task is work on it, so its pet plays even at a step where it would wait. */
function workerOf(step: FactoryStep, agents: Agents, waiting: boolean): WorkerActivity | null {
  if (step === 'shipped') return null;
  if (agents.working > 0) return 'carrying';
  if (agents.open) return 'playing';
  if (step === 'awaiting') return null;
  return waiting ? 'waiting-on-others' : 'idle';
}

/** A carrying crew's size: 1 to 3 picked from the key, so it holds across refreshes, and at least one per agent. */
function crewOf(key: string, worker: WorkerActivity | null, working: number): Crew {
  if (worker === null) return 0;
  if (worker === 'playing') return 2;
  if (worker !== 'carrying') return 1;
  const picked = 1 + (hashOf(`${key} crew`) % 3);
  return Math.min(3, Math.max(picked, working)) as Crew;
}

/** A ticket's kind by its Jira issue type, which its PRs share; a PR alone or a Slack message has none to tell. */
function kindOf(task: Task): Kind {
  const type = task.kind === 'work' ? task.ticket?.item.metadata.issueType : null;
  if (typeof type !== 'string' || type.trim() === '') return null;
  return BUG_TYPE.test(type) ? 'bug' : 'task';
}

/**
 * Someone else holds the ticket; or the task is in review and all there is to it is the owner's PRs, each waiting on
 * reviewers: no approval, no changes asked for, and no comments waiting on the owner.
 */
function waitsOnOthers({ ticket, prs }: Work, step: FactoryStep): boolean {
  if (ticket !== null && heldBySomeoneElse(ticket.item)) return true;
  return step === 'review' && prs.length > 0 && prs.every((pr) => waitsOnReviewers(pr.item));
}

/** The ticket's own status in Jira; for PRs alone, the first one's state on GitHub. */
function statusOf({ ticket, prs }: Work): string | null {
  if (ticket !== null) return typeof ticket.item.metadata.status === 'string' ? ticket.item.metadata.status : null;
  const pr = prs[0]!.item;
  if (pr.metadata.draft === true) return 'Draft PR';
  if (pr.metadata.reviewDecision === 'changes-requested') return 'Changes requested';
  if (typeof pr.metadata.approvals === 'number' && pr.metadata.approvals > 0) return 'Approved';
  return mine(pr) ? 'Waiting on review' : 'Review requested';
}

const mine = (pr: IntakeItem): boolean => pr.metadata.role === 'author';

const waitsOnReviewers = (pr: IntakeItem): boolean =>
  mine(pr) &&
  pr.metadata.draft !== true &&
  (pr.metadata.approvals ?? 0) === 0 &&
  pr.metadata.reviewDecision !== 'changes-requested' &&
  (pr.metadata.unanswered ?? 0) === 0;

/**
 * A Space opened for an item says what its Claude is doing; one whose Claude ended has no session open. An item with
 * no such Space has a session open when the worker app says so: iTerm and Herdr cannot tell more.
 */
function agentsOn(members: readonly IntakeItem[], spaces: readonly WorkspaceSpace[], sessions: OpenSessions): Agents {
  const ids = new Set(members.map(({ id }) => id));
  const opened = spaces.filter((space) => space.itemId !== undefined && ids.has(space.itemId));
  return {
    working: opened.filter((space) => space.agent === 'working').length,
    open: members.some(
      ({ id }) =>
        opened.some((space) => space.itemId === id && space.agent !== 'ended') ||
        (!opened.some((space) => space.itemId === id) && hasSession(sessions, id)),
    ),
  };
}

const hasSession = (sessions: OpenSessions, id: ItemId): boolean => (sessions[id]?.length ?? 0) > 0;

/** A hue of its own for each key, the same on every run: the key's hash picks it. */
export const hueOf = (key: string): number => hashOf(key) % 360;

/**
 * The text's FNV-1a hash, stirred so that keys differing in one character land far apart (MurmurHash3's finish): FNV
 * alone gave PLAT-480 to PLAT-491 just two hues. The same on every run.
 */
export function hashOf(text: string): number {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}
