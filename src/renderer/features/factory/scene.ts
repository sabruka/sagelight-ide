// The Factory's scene: the owner's work items at the step of the team's flow each has reached, and what each one's pet
// is doing there. A work item is a Jira ticket with the PRs naming its key, a PR alone, or a Slack message. Pure, so the
// rules are tested without the view.

import type { IntakeEntry, IntakeItem, ItemId, OpenSessions, WorkspaceSpace } from '@shared/domain';
import type { FactoryStep } from '@shared/factory';
import { jiraKeysOf, projectsOf } from '@shared/jira-keys';
import { ideStatusOf, type IdeStatus } from '@shared/statuses';
import { heldBySomeoneElse, ticketStarted } from '@shared/tickets';

export const STEP_NAMES: Readonly<Record<FactoryStep, string>> = {
  awaiting: 'Awaiting Development',
  development: 'In Development',
  qa: 'In QA',
  review: 'In Review',
  shipped: 'Shipped',
};

/**
 * `carrying`: an agent works on it, moving it on to the next step. `playing`: a session is open on it, but no agent is
 * working. `waiting-on-others`: someone other than the owner holds it up. `idle`: the owner's, with no session open.
 */
export type WorkerActivity = 'carrying' | 'playing' | 'waiting-on-others' | 'idle';

export interface TaskColour {
  body: string;
  shade: string;
}

export interface FactoryTask {
  /** The Jira key; else the PR's external id, or the Slack message's item id. */
  key: string;
  /** What the task is called where it shows: its key, or "Slack" for a message, whose key means nothing to the owner. */
  name: string;
  title: string;
  /** The ticket's status in Jira, or the PR's state when there is no ticket; null for a Slack message. */
  status: string | null;
  step: FactoryStep;
  colour: TaskColour;
  /** Null: a package. Nobody has picked the task up, or it shipped. */
  worker: WorkerActivity | null;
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

/** What agents are doing on a task: one is working, a session is open, or none is. */
type Agent = 'working' | 'open' | null;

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
    const agent = agentOn(items, spaces, sessions);
    const step = stepOf(task, agent);
    if (step === null) continue;
    scene[step].push({
      key: task.key,
      name: task.kind === 'message' ? 'Slack' : task.key,
      title: items[0]!.title,
      status: task.kind === 'message' ? null : statusOf(task),
      step,
      colour: colourOf(task.key),
      worker: workerOf(step, agent, task.kind === 'work' && waitsOnOthers(task, step)),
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
function stepOf(task: Task, agent: Agent): FactoryStep | null {
  if (task.kind === 'message') {
    const { pin, addedAt } = task.entry;
    return (pin?.pinned ?? addedAt !== null) || agent !== null ? 'development' : 'awaiting';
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
function workerOf(step: FactoryStep, agent: Agent, waiting: boolean): WorkerActivity | null {
  if (step === 'shipped') return null;
  if (agent === 'working') return 'carrying';
  if (agent === 'open') return 'playing';
  if (step === 'awaiting') return null;
  return waiting ? 'waiting-on-others' : 'idle';
}

/**
 * Someone else holds the ticket; or the task is in review and all there is to it is the owner's PRs, each waiting on
 * reviewers: no approval and no changes asked for.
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
  pr.metadata.reviewDecision !== 'changes-requested';

/**
 * A Space opened for an item says what its Claude is doing; one whose Claude ended has no session open. An item with
 * no such Space has a session open when the worker app says so: iTerm and Herdr cannot tell more.
 */
function agentOn(members: readonly IntakeItem[], spaces: readonly WorkspaceSpace[], sessions: OpenSessions): Agent {
  const agents = members.map(({ id }): Agent => {
    const opened = spaces.filter((space) => space.itemId === id);
    if (opened.some((space) => space.agent === 'working')) return 'working';
    if (opened.some((space) => space.agent !== 'ended')) return 'open';
    return opened.length === 0 && hasSession(sessions, id) ? 'open' : null;
  });
  if (agents.includes('working')) return 'working';
  return agents.includes('open') ? 'open' : null;
}

const hasSession = (sessions: OpenSessions, id: ItemId): boolean => (sessions[id]?.length ?? 0) > 0;

/** A colour of its own for each key, the same on every run: the key's hash picks the hue. */
export function colourOf(key: string): TaskColour {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const hue = (hash >>> 0) % 360;
  return { body: `hsl(${hue} 70% 62%)`, shade: `hsl(${hue} 55% 38%)` };
}
