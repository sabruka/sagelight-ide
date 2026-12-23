// Start, QA, Review and Review Comments: find the repo for an item, let the owner confirm it, then open Claude in their
// worker app. The worker app owns the session from there on; Sagelight only asks whether it is still open, for Resume,
// and hands a PR's actions to the session open on its ticket instead of opening another.

import {
  LAUNCH_PURPOSES,
  TERMINAL_APPS,
  type ClaudeRun,
  type IntakeItem,
  type ItemId,
  type LaunchPlan,
  type LaunchPurpose,
  type LaunchResult,
  type LaunchToken,
  type OpenSessions,
  type ResumeResult,
  type TerminalApp,
} from '@shared/domain';
import { dirname } from 'node:path';
import { JIRA_KEY } from '../../domain/metadata';
import type { Clipboard, ItemLookup, LaunchAdvice, LaunchAdvisor, LocalRepo, SettingsStore } from '../../domain/ports';
import { escapeHtml } from '../../domain/pull-requests';
import { briefPrompt, renderBrief, writeBrief } from './briefs';
import type { LaunchRecords } from './launch-records';
import { jiraKeysOf, parentTicketOf, projectsOf, reviewSessionTitle, ticketOfPullRequest } from '@shared/jira-keys';
import {
  createProjectFolder,
  findProjectFolders,
  listProjectFolders,
  nodeProjectFs,
  type ProjectFs,
} from './project-folders';
import { expandHome, tildify } from './repos';
import { shortTitle, type SessionProbe, type TerminalAppLauncher } from './terminal-apps';

/**
 * Start covers Jira tickets (the owner's skill) and Slack messages (Claude's prompt); QA covers Jira; Review covers PRs
 * someone asked the owner to review; Review Comments covers the owner's own PRs.
 */
export function offersLaunch(item: Pick<IntakeItem, 'kind' | 'metadata'>, purpose: LaunchPurpose): boolean {
  switch (purpose) {
    case 'pick-up':
      return item.kind === 'jira' || item.kind === 'slack';
    case 'qa':
      return item.kind === 'jira';
    case 'review':
      return item.kind === 'github-pr' && item.metadata.role === 'review-requested';
    case 'review-comments':
      return item.kind === 'github-pr' && item.metadata.role === 'author';
  }
}

const PURPOSE_LABEL: Record<LaunchPurpose, string> = {
  'pick-up': 'Start',
  qa: 'QA',
  review: 'Review',
  'review-comments': 'Review Comments',
};

/** What the owner presses to open a closed session again. */
const AGAIN: Record<LaunchPurpose, string> = {
  'pick-up': 'Press Start again',
  qa: 'Press Start again',
  review: 'Review it again',
  'review-comments': 'Press Review Comments again',
};

/** Where QA's prompt names the ticket. */
export const TICKET_PLACEHOLDER = '<TICKET>';

/** What Start asks Claude on a Jira ticket when no pick-up skill is set. */
export const BUILT_IN_PICK_UP_PROMPT =
  'Pick up <TICKET>: read the ticket, find the work it asks for in this repo, and propose a plan before changing anything.';

/** A GitHub PR link and nothing more: Review's prompt carries it. */
const GITHUB_PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

/** What Review asks Claude about a PR. Claude posts nothing until the owner says so. */
export const reviewPrompt = (url: string): string =>
  `Review ${url}: read its description, the Jira ticket it names and its diff with gh, check the change does what they ask, then list what you would change, most serious first. Post nothing to GitHub until I say so.`;

/**
 * What Review Comments asks Claude about the owner's own PR: the owner's words, with the PR's link, then their rule for
 * bot comments with nothing to answer.
 */
export const reviewCommentsPrompt = (url: string): string =>
  `Please look at any unresolved/unanswered/unresponded comment on ${url}, and for each make a judgement. If you're unsure, stop and ask me. Either respond with an affirmation we'll implement the change (and do so + push) (with a thumbs-up emoji if the commenter is a bot), or a rejection as to why we're not going to do it (with a thumbs-down emoji if the commenter is a bot). For a bot or GitHub Actions comment that has nothing to answer, add a thumbs-up reaction without replying, so it reads as responded-to.`;

/** Start's prompt for a Jira ticket: the pick-up skill with the key after it, else the built-in prompt. */
export const pickUpPrompt = (skill: string, key: string): string =>
  skill.trim() === '' ? BUILT_IN_PICK_UP_PROMPT.replaceAll(TICKET_PLACEHOLDER, key) : `${skill} ${key}`;

export interface LaunchServiceDeps {
  items: ItemLookup;
  /** Every item in Intake: the ones Resume looks for sessions of. */
  allItems: () => readonly IntakeItem[];
  /** The handles worker apps returned at launch. */
  records: LaunchRecords;
  settings: Pick<SettingsStore, 'get' | 'update'>;
  advisor: LaunchAdvisor;
  /** The repos in the given folders (`settings.repoFolders`). */
  repos: (roots: readonly string[]) => LocalRepo[];
  apps: Readonly<Record<TerminalApp, TerminalAppLauncher>>;
  /** Where a PR's prompt goes for the owner to paste, when the session it belongs in is in an app that takes none. */
  clipboard: Clipboard;
  /** desktop.pickFolder in production, opened at `startAt` when given. Null when the owner cancels. */
  pickFolder: (title: string, startAt: string | null) => Promise<string | null>;
  exists: (path: string) => boolean;
  /** The `claude` the terminal app runs: an absolute path, so the owner's shell aliases do not matter. */
  claudeBinary: string;
  briefsDir: string;
  newToken: () => LaunchToken;
  home: string;
  /** How long Claude may take to pick the repo. */
  adviceTimeoutMs?: number;
  /** Where multi-repo project folders are found and made; the real disk by default. */
  projectFs?: ProjectFs;
}

interface Pending {
  plan: LaunchPlan;
  item: IntakeItem;
  prompt: string;
  /** `sessionName` as the launch was planned. */
  name: string;
}

/** Plans the owner walked away from are dropped, oldest first, past this many. */
const MAX_PENDING = 20;
const ADVICE_TIMEOUT_MS = 90_000;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The PR's link, which lands in Claude's prompt: so a bare GitHub PR link and nothing more. */
function prLink(pr: IntakeItem): string {
  if (!GITHUB_PR_URL.test(pr.url)) throw new Error(`not a GitHub PR link: ${pr.url}`);
  return pr.url;
}

/** What an action on a PR asks Claude, with the PR's link: Review, or Review Comments (`offersLaunch`). */
const prPrompt = (pr: IntakeItem, purpose: LaunchPurpose): string =>
  purpose === 'review' ? reviewPrompt(prLink(pr)) : reviewCommentsPrompt(prLink(pr));

/**
 * The tab or Space name. Herdr finds the session again by it, so it stays the same for an item and purpose. A review,
 * and Review Comments, are named for the ticket the PR names (`projects`: the Jira projects in Intake), else for the
 * PR.
 */
export function launchTitle(
  item: IntakeItem,
  purpose: LaunchPurpose,
  projects: ReadonlySet<string> = new Set(),
): string {
  if (purpose === 'qa') return `QA ${item.externalId}`;
  if (purpose === 'review') return reviewSessionTitle(item, projects);
  if (purpose === 'review-comments')
    return `Review Comments: ${ticketOfPullRequest(item, projects) ?? item.externalId}`;
  return item.kind === 'jira' ? item.externalId : item.title;
}

/** What `sessionName` calls a session on a PR, named for the ticket the PR names. */
const PR_SESSION_LABEL: Partial<Record<LaunchPurpose, string>> = {
  review: 'Review Requested',
  'review-comments': 'Review Comments',
};

/** Control characters and runs of spaces, which a session name shows as one space. */
const UNPRINTABLE = /[\p{Cc}\s]+/gu;

/**
 * The name Claude Code shows for the session (`claude --name`: its prompt box, /resume picker and terminal title):
 * `Sagelight IDE: In Progress: PLAT-482`, from the ticket's status as the launch is planned (Start or QA when it has
 * none); `Sagelight IDE: Review Requested: PLAT-482` for a review and `Sagelight IDE: Review Comments: PLAT-482` for
 * Review Comments, else the PR; `Sagelight IDE: Slack: <message>`. Unlike `launchTitle`, it may change between
 * launches: nothing finds a session by it.
 */
export function sessionName(item: IntakeItem, purpose: LaunchPurpose, projects: ReadonlySet<string>): string {
  const status = typeof item.metadata.status === 'string' ? item.metadata.status : '';
  const oneLine = (text: string): string => text.replace(UNPRINTABLE, ' ').trim();
  const onPr = PR_SESSION_LABEL[purpose];
  const [label, subject] =
    onPr !== undefined
      ? [onPr, ticketOfPullRequest(item, projects) ?? item.externalId]
      : item.kind === 'jira'
        ? [oneLine(status) || PURPOSE_LABEL[purpose], item.externalId]
        : ['Slack', shortTitle(oneLine(item.title))];
  return `Sagelight IDE: ${label}: ${oneLine(subject)}`;
}

const probeKey = (itemId: ItemId, purpose: LaunchPurpose): string => `${purpose} ${itemId}`;

/** A Claude session open in a worker app: what it was opened for, and the handle the app's `focus` and `send` take. */
interface OpenSession {
  app: TerminalApp;
  handle: string;
  title: string;
  purpose: LaunchPurpose;
}

/** A tab or Space open in a worker app on a work item: one Start or QA opened, or one named for a ticket as they are. */
export interface OpenWindow {
  app: TerminalApp;
  /** What the app's `close` takes. */
  handle: string;
  title: string;
  itemId: ItemId;
  purpose: LaunchPurpose;
}

/** A Space named as Start or QA names one for a ticket, `PLAT-482` or `QA PLAT-482`, Intake having it or not. */
function ticketWindow(title: string): { itemId: ItemId; purpose: LaunchPurpose } | null {
  const qa = title.startsWith('QA ');
  const key = qa ? title.slice(3) : title;
  return JIRA_KEY.test(key) ? { itemId: `jira:${key}` as ItemId, purpose: qa ? 'qa' : 'pick-up' } : null;
}

export class LaunchService {
  private readonly pending = new Map<LaunchToken, Pending>();

  constructor(private readonly deps: LaunchServiceDeps) {}

  /** Finds the folder and prepares the prompt. Opens nothing until the owner confirms. */
  async plan(itemId: ItemId, purpose: LaunchPurpose, app?: TerminalApp): Promise<LaunchPlan> {
    const item = this.deps.items.get(itemId);
    if (!item) throw new Error(`That item is no longer in Intake.`);
    if (!offersLaunch(item, purpose)) throw new Error(`${PURPOSE_LABEL[purpose]} doesn't work on ${item.kind} items.`);
    const ticket = item.kind === 'jira';
    // The key or link lands in Claude's prompt, so it must be a bare Jira key or PR link and nothing more.
    if (ticket && !JIRA_KEY.test(item.externalId)) throw new Error(`not a Jira key: ${item.externalId}`);
    if (item.kind === 'github-pr') prLink(item);

    const settings = this.deps.settings.get();
    const token = this.deps.newToken();
    const fromSlack = item.kind === 'slack';
    const advice = await this.advise(item, purpose, fromSlack);
    const prompt = (() => {
      switch (purpose) {
        case 'qa':
          return settings.qaPrompt.replaceAll(TICKET_PLACEHOLDER, item.externalId);
        case 'review':
        case 'review-comments':
          return prPrompt(item, purpose);
        case 'pick-up':
          return ticket
            ? pickUpPrompt(settings.pickUpSkill, item.externalId)
            : (advice.prompt ?? briefPrompt(writeBrief(this.deps.briefsDir, token, renderBrief(item))));
      }
    })();
    const { folder, why, project } = this.placeOf(item, advice);
    const plan: LaunchPlan = {
      token,
      itemId,
      purpose,
      title: this.title(item, purpose),
      folder,
      folderLabel: folder === null ? null : tildify(folder, this.deps.home),
      why,
      app: app ?? settings.terminalApp,
      project,
    };
    this.remember({ plan, item, prompt, name: sessionName(item, purpose, projectsOf(this.deps.allItems())) });
    return plan;
  }

  /** Opens Claude in the plan's folder. */
  async launch(token: LaunchToken): Promise<LaunchResult> {
    const pending = this.take(token);
    if (pending.plan.folder === null) throw new Error('No folder to open yet. Use Select Path.');
    return this.open(pending, pending.plan.folder);
  }

  /** Asks for a folder, saves it for the item's project or repo, and opens Claude there. Null if cancelled. */
  async launchElsewhere(token: LaunchToken): Promise<LaunchResult | null> {
    const pending = this.take(token);
    // Opens where the plan pointed: the right folder is usually a sibling or a child of the wrong one.
    const picked = await this.deps.pickFolder(`Choose the folder for ${pending.plan.title}`, pending.plan.folder);
    if (picked === null) return null;
    const key = pending.item.workspaceKey;
    // A multi-repo folder saved under the Jira project would become every ticket's fallback there.
    if (key !== null && pending.plan.project === null) {
      const { workspaceMap } = this.deps.settings.get();
      this.deps.settings.update({ workspaceMap: { ...workspaceMap, [key]: picked } });
    }
    return this.open(pending, picked);
  }

  /**
   * Makes the multi-repo project folder `name`, with a link to the local clone of each repo the plan needs, and opens
   * Claude there. Rejects, making nothing, when a repo has no clone or the name is taken.
   */
  async createProject(token: LaunchToken, name: string): Promise<LaunchResult> {
    const pending = this.take(token);
    const project = pending.plan.project;
    if (project === null || !project.canCreate) throw new Error('This launch has no project folder to create.');
    const { repoFolders, multiRepoFolder } = this.deps.settings.get();
    const clones = this.deps.repos(repoFolders);
    const linked = project.needed.map((repo) => {
      const clone = clones.find((candidate) => candidate.origin?.toLowerCase() === repo);
      if (!clone) throw new Error(`${repo} isn't cloned under ${repoFolders.join(', ')}.`);
      return clone;
    });
    const root = expandHome(multiRepoFolder, this.deps.home);
    const folder = createProjectFolder(root, name.trim(), linked, this.deps.projectFs ?? nodeProjectFs);
    try {
      return await this.open(pending, folder);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Created ${tildify(folder, this.deps.home)}, but couldn't open Claude: ${why} Start again to open it there.`,
        { cause: error },
      );
    }
  }

  discard(token: LaunchToken): void {
    this.pending.delete(token);
  }

  /**
   * The Claude sessions still open, for every item and purpose Sagelight could have opened: in the app Settings names,
   * and in any other app Start opened one in.
   */
  async sessions(): Promise<OpenSessions> {
    const fallback = this.deps.settings.get().terminalApp;
    const wanted = this.deps
      .allItems()
      .flatMap((item) =>
        LAUNCH_PURPOSES.filter((purpose) => offersLaunch(item, purpose)).map((purpose) => ({ item, purpose })),
      );
    const open: Record<ItemId, LaunchPurpose[]> = {};
    for (const app of TERMINAL_APPS) {
      const asked = wanted
        .filter(({ item, purpose }) => app === fallback || this.launchedIn(app, item, purpose))
        .map(({ item, purpose }) => ({ itemId: item.id, purpose, probe: this.probe(app, item, purpose) }));
      if (asked.length === 0) continue;
      const found = await this.deps.apps[app].findSessions(asked.map(({ probe }) => probe));
      for (const { itemId, purpose, probe } of asked) {
        if (found.has(probe.key) && !open[itemId]?.includes(purpose)) (open[itemId] ??= []).push(purpose);
      }
    }
    return open;
  }

  /**
   * Every Claude action on an item. Where `sessionFor` finds a session, the action's prompt goes there as a new
   * message: typed in once Claude's turn is over (the Workspace, and iTerm's sessions with Sagelight's hooks), refused
   * mid-turn, else put on the clipboard as the app switches to the session (Herdr, and iTerm's sessions from before
   * the hooks). Otherwise it plans a new session, in `app` when given, for the owner to confirm.
   */
  async run(itemId: ItemId, purpose: LaunchPurpose, app?: TerminalApp): Promise<ClaudeRun> {
    const item = this.deps.items.get(itemId);
    if (!item) throw new Error(`That item is no longer in Intake.`);
    if (!offersLaunch(item, purpose)) throw new Error(`${PURPOSE_LABEL[purpose]} doesn't work on ${item.kind} items.`);
    const session = await this.sessionFor(item, purpose);
    if (!session) return { kind: 'plan', plan: await this.plan(itemId, purpose, app) };
    const prompt = prPrompt(item, purpose);
    const into = this.deps.apps[session.app];
    const where = { app: session.app, title: session.title };
    const outcome = (await into.send?.(session.handle, prompt)) ?? 'unknown';
    if (outcome === 'busy')
      throw new Error(`Claude in ${session.title} is busy, so nothing was sent. Try again once it's done.`);
    if (outcome === 'sent') return { kind: 'sent', ...where };
    // Copied first, so the message is ready to paste once the app comes to the front.
    await this.deps.clipboard.write({ text: prompt, html: escapeHtml(prompt) });
    await into.focus(session.handle);
    return { kind: 'copied', ...where };
  }

  /**
   * Where a Claude action on `item` runs. A PR's goes into the Claude session open on the ticket it nests under,
   * whatever that session was opened for, else into the PR's own session for `purpose` while that is open. Null for a
   * new session: every action on a ticket or Slack message, and a PR's with neither open.
   */
  private async sessionFor(item: IntakeItem, purpose: LaunchPurpose): Promise<OpenSession | null> {
    if (item.kind !== 'github-pr') return null;
    const parent = parentTicketOf(item, this.deps.allItems());
    return (parent && (await this.anySession(parent))) ?? (await this.findSession(item, purpose));
  }

  /**
   * Brings the app the item's session is open in to the front on it: the session for `purpose`, else whichever is
   * open (`anySession`).
   */
  async resume(itemId: ItemId, purpose?: LaunchPurpose): Promise<ResumeResult> {
    const item = this.deps.items.get(itemId);
    if (!item) throw new Error(`That item is no longer in Intake.`);
    const open = purpose ? await this.findSession(item, purpose) : await this.anySession(item);
    if (!open) {
      throw new Error(
        purpose
          ? `The Claude session for ${this.title(item, purpose)} has closed. ${AGAIN[purpose]}.`
          : `The Claude session on ${item.externalId} has closed.`,
      );
    }
    await this.deps.apps[open.app].focus(open.handle);
    return { app: open.app, title: open.title };
  }

  /** The item's session for `purpose`, in the app it was last launched in first. */
  private async findSession(item: IntakeItem, purpose: LaunchPurpose): Promise<OpenSession | null> {
    const launchedIn = this.deps.records
      .all()
      .filter((record) => record.itemId === item.id && record.purpose === purpose)
      .map((record) => record.app)
      .reverse();
    const apps = [...new Set([...launchedIn, this.deps.settings.get().terminalApp])];
    for (const app of apps) {
      const probe = this.probe(app, item, purpose);
      const handle = (await this.deps.apps[app].findSessions([probe])).get(probe.key);
      if (handle !== undefined) return { app, handle, title: probe.title, purpose };
    }
    return null;
  }

  /**
   * The item's open session, whatever it was opened for: one whose Claude still runs first, then the one launched
   * last.
   */
  private async anySession(item: IntakeItem): Promise<OpenSession | null> {
    const found: OpenSession[] = [];
    for (const purpose of LAUNCH_PURPOSES.filter((candidate) => offersLaunch(item, candidate))) {
      const session = await this.findSession(item, purpose);
      if (session) found.push(session);
    }
    const records = this.deps.records.all();
    const running = (session: OpenSession) => this.deps.apps[session.app].isRunning?.(session.handle) ?? true;
    const launched = (session: OpenSession) =>
      records.findLastIndex(
        (record) => record.itemId === item.id && record.purpose === session.purpose && record.app === session.app,
      );
    const [first] = found.toSorted((a, b) => Number(running(b)) - Number(running(a)) || launched(b) - launched(a));
    return first ?? null;
  }

  /**
   * Every tab or Space open on a work item, Claude still running in it or not: found by the handle a launch recorded,
   * else by its name. iTerm is asked only when Start opened a tab there, so macOS never asks about it for nothing.
   */
  async openWindows(): Promise<OpenWindow[]> {
    const records = this.deps.records.all();
    const items = new Map(this.deps.allItems().map((item) => [item.id, item]));
    const named = new Map<string, { itemId: ItemId; purpose: LaunchPurpose }>();
    for (const item of items.values()) {
      for (const purpose of LAUNCH_PURPOSES.filter((p) => offersLaunch(item, p))) {
        named.set(shortTitle(this.title(item, purpose)), { itemId: item.id, purpose });
      }
    }
    const windows: OpenWindow[] = [];
    for (const app of TERMINAL_APPS) {
      const recorded = records.filter((record) => record.app === app && record.handle !== null);
      if (app === 'iterm' && recorded.length === 0) continue;
      for (const { handle, title } of await this.deps.apps[app].listWindows()) {
        const record = recorded.findLast((candidate) => candidate.handle === handle);
        const match = record ?? (title === null ? null : (named.get(title) ?? ticketWindow(title)));
        if (!match) continue;
        const item = items.get(match.itemId);
        const shown = title ?? (item ? this.title(item, match.purpose) : match.itemId.replace(/^[a-z-]+:/, ''));
        windows.push({ app, handle, title: shown, itemId: match.itemId, purpose: match.purpose });
      }
    }
    return windows;
  }

  /** Closes a tab or Space `openWindows` found. */
  closeWindow(app: TerminalApp, handle: string): Promise<void> {
    return this.deps.apps[app].close(handle);
  }

  private launchedIn(app: TerminalApp, item: IntakeItem, purpose: LaunchPurpose): boolean {
    return this.deps.records
      .all()
      .some((record) => record.app === app && record.itemId === item.id && record.purpose === purpose);
  }

  private probe(app: TerminalApp, item: IntakeItem, purpose: LaunchPurpose): SessionProbe {
    const handles = this.deps.records
      .all()
      .filter((record) => record.app === app && record.itemId === item.id && record.purpose === purpose)
      .flatMap((record) => (record.handle === null ? [] : [record.handle]));
    return { key: probeKey(item.id, purpose), title: this.title(item, purpose), handles };
  }

  /** `launchTitle`, with a session on a PR named for a ticket of any Jira project in Intake. */
  private title(item: IntakeItem, purpose: LaunchPurpose): string {
    return launchTitle(item, purpose, item.kind === 'github-pr' ? projectsOf(this.deps.allItems()) : new Set());
  }

  /**
   * Claude picks among the owner's repos, with the folders they picked before as hints. When it cannot run, or finds
   * nothing, the folder saved for the item's project or repo stands in.
   */
  private async advise(item: IntakeItem, purpose: LaunchPurpose, wantsPrompt: boolean): Promise<LaunchAdvice> {
    const { repoFolders, workspaceMap, multiRepoFolder } = this.deps.settings.get();
    const key = item.workspaceKey;
    const saved = key === null ? undefined : workspaceMap[key];
    const fallback = saved !== undefined && this.deps.exists(saved) ? saved : null;
    const usingSaved = ` Using the folder you picked for ${key} before.`;
    const repos = this.deps.repos(repoFolders);
    const projects = listProjectFolders(
      expandHome(multiRepoFolder, this.deps.home),
      this.deps.projectFs ?? nodeProjectFs,
    );
    if (repos.length === 0 && projects.length === 0 && !wantsPrompt) {
      const none = `No git repos in ${repoFolders.join(', ') || 'the repo folders (Settings → Start)'}.`;
      return { folders: fallback ? [fallback] : [], why: fallback ? `${none}${usingSaved}` : none, prompt: null };
    }
    try {
      const signal = AbortSignal.timeout(this.deps.adviceTimeoutMs ?? ADVICE_TIMEOUT_MS);
      const advice = await this.deps.advisor.advise(
        { item, purpose, repos, projects, savedFolders: workspaceMap, wantsPrompt },
        signal,
      );
      if (advice.folders.length > 0 || fallback === null) return advice;
      return { ...advice, folders: [fallback], why: `${advice.why}${usingSaved}` };
    } catch (error) {
      const failed = `Claude couldn't pick a repo: ${message(error)}.`;
      return { folders: fallback ? [fallback] : [], why: fallback ? `${failed}${usingSaved}` : failed, prompt: null };
    }
  }

  /**
   * The repos an item needs: those of the PRs in Intake naming its Jira key, and those Claude picked; `owner/repo`,
   * lowercase, distinct, sorted.
   */
  private neededRepos(item: IntakeItem, advice: LaunchAdvice): string[] {
    const projects = projectsOf([item]);
    const [key] = jiraKeysOf(item, projects);
    const fromPrs = key
      ? this.deps
          .allItems()
          .filter((other) => other.kind === 'github-pr' && jiraKeysOf(other, projects).includes(key))
          .flatMap((other) => (other.workspaceKey ? [other.workspaceKey] : []))
      : [];
    const clones = this.deps.repos(this.deps.settings.get().repoFolders);
    const fromAdvice = advice.folders.flatMap(
      (folder) => clones.find((clone) => clone.folder === folder)?.origin ?? [],
    );
    return [...new Set([...fromPrs, ...fromAdvice].map((repo) => repo.toLowerCase()))].sort();
  }

  /**
   * A project folder Claude picked comes first, wherever it listed it: the owner would rather work there. Otherwise,
   * one repo: Claude's pick. Two or more: the project folder linking them all, or none yet.
   */
  private placeOf(item: IntakeItem, advice: LaunchAdvice): Pick<LaunchPlan, 'folder' | 'why' | 'project'> {
    const root = expandHome(this.deps.settings.get().multiRepoFolder, this.deps.home);
    const project = advice.folders.find((folder) => dirname(folder) === root);
    if (project !== undefined) return { folder: project, why: advice.why, project: null };
    const needed = this.neededRepos(item, advice);
    if (needed.length < 2) return { folder: advice.folders[0] ?? null, why: advice.why, project: null };
    const [match] = findProjectFolders(root, needed, this.deps.projectFs ?? nodeProjectFs);
    const repos = needed.join(' and ');
    return match
      ? { folder: match.folder, why: `It links ${repos}.`, project: { needed, canCreate: false } }
      : { folder: null, why: `No project folder links ${repos}.`, project: { needed, canCreate: true } };
  }

  private async open({ plan, prompt, name }: Pending, folder: string): Promise<LaunchResult> {
    if (!this.deps.exists(folder)) throw new Error(`${tildify(folder, this.deps.home)} doesn't exist.`);
    const argv = [this.deps.claudeBinary, '--name', name, '--', prompt];
    const { token, itemId, title } = plan;
    const handle = await this.deps.apps[plan.app].open({ token, itemId, title, folder, argv });
    this.pending.delete(plan.token);
    this.deps.records.add({ itemId: plan.itemId, purpose: plan.purpose, app: plan.app, handle });
    return { app: plan.app, title: plan.title, folder: tildify(folder, this.deps.home) };
  }

  private take(token: LaunchToken): Pending {
    const pending = this.pending.get(token);
    if (!pending) throw new Error('That launch expired. Press Start again.');
    return pending;
  }

  private remember(pending: Pending): void {
    this.pending.set(pending.plan.token, pending);
    for (const token of this.pending.keys()) {
      if (this.pending.size <= MAX_PENDING) break;
      this.pending.delete(token);
    }
  }
}
