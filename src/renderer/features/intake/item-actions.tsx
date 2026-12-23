// What the owner can do to an item in Intake, wherever it shows: its row in Intake, or its pet or package in the
// Factory. One action runs at a time. A Claude action goes into the session it belongs in, or finds the folder for a
// new one and asks to confirm it; some actions ask first in a panel. A finished action can leave a line on the item,
// and a failed one says what went wrong.

import { IDE_STATUS_LABEL, STEP_LABEL, type FlowStep, type MoveTarget } from '@shared/statuses';
import { useState } from 'react';
import type {
  BumpDirection,
  ClaudeRun,
  IntakeEntry,
  IntakeItem,
  ItemId,
  LaunchPlan,
  LaunchPurpose,
  LaunchResult,
  ResumeResult,
  SprintPerson,
  TerminalApp,
} from '@shared/domain';
import { sagelight } from '../../api';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { errorMessage } from '../../ui/remote';
import { LAUNCH_LABEL, TERMINAL_APP_LABEL, type MoreAction, type PrimaryAction } from './item-launch';
import type { PullRequestAction } from './merge';
import {
  AssignPicker,
  LaunchConfirm,
  PullRequestConfirm,
  ReadyConfirm,
  WontDoConfirm,
  type LaunchChoice,
} from './RowPanels';

/** What can be open on an item. One at a time, so two panels never fight over focus. */
export type RowPanel =
  | { kind: 'bump'; direction: BumpDirection }
  | { kind: 'park' }
  | { kind: 'snooze' }
  /** The + menu next to the primary. */
  | { kind: 'more' }
  /** `pr` is the ticket's linked PR when Merge PR on a ticket asked; else the item's own PR. */
  | { kind: 'pr-confirm'; action: PullRequestAction; pr?: IntakeItem }
  /** Mark Ready for Review on the owner's draft. */
  | { kind: 'ready-confirm'; pr: IntakeItem }
  /** Close Ticket as Won't Do: asks for the comment first. */
  | { kind: 'wont-do' }
  /** Move to In QA and Assign: asks who, from the sprint board, first. */
  | { kind: 'assign' }
  /** Assign To…: asks who, from the sprint board, or Unassigned. */
  | { kind: 'assign-to' }
  /** Start or QA found a folder: the owner confirms it before Claude opens. */
  | { kind: 'launch'; plan: LaunchPlan };

export interface RowNotice {
  itemId: ItemId;
  tone: 'error' | 'info';
  text: string;
}

/** Everything any view can ask to do to an item. */
export interface ItemActions {
  openPanel: (id: ItemId, panel: RowPanel) => void;
  closePanel: () => void;
  /** Runs the item's primary action. */
  primary: (entry: IntakeEntry, action: PrimaryAction) => void;
  /** Runs a + action, or opens the panel it asks in first. True when it runs at once. */
  more: (entry: IntakeEntry, action: MoreAction) => boolean;
  /** A nested PR's Resume: switches to the Claude session open on its parent ticket. */
  resumeParent: (entry: IntakeEntry, ticket: IntakeItem) => void;
  /** The owner's answer to "Open Claude in …?". */
  confirmLaunch: (entry: IntakeEntry, plan: LaunchPlan, choice: LaunchChoice) => void;
  /** Merges or closes the item's PR, or the ticket's linked `pr`, once the owner has confirmed. */
  pullRequest: (entry: IntakeEntry, action: PullRequestAction, pr?: IntakeItem) => void;
  /** Marks the owner's draft ready and copies a review request message, once the owner has confirmed. */
  markReady: (entry: IntakeEntry, pr: IntakeItem) => void;
  /** Posts the owner's comment on the ticket, then closes it as Won't Do. */
  closeWontDo: (entry: IntakeEntry, comment: string) => void;
  /**
   * Moves the ticket one step: In Progress to In Review, or In Review to In QA, assigned to `assignee` when given, or
   * to nobody when null.
   */
  moveTicket: (entry: IntakeEntry, to: MoveTarget, assignee?: SprintPerson | null) => void;
  /** Assign To…: hands the ticket to `assignee`, or to nobody when null, without moving it. */
  assignTicket: (entry: IntakeEntry, assignee: SprintPerson | null) => void;
  /** Who is on the ticket's sprint board, for Move to In QA and Assign, and Assign To…. */
  sprintPeople: (entry: IntakeEntry) => Promise<SprintPerson[]>;
  dismissNotice: () => void;
}

const NO_FOLDER = 'No folder picked, so nothing started.';
const opened = ({ app, title, folder }: LaunchResult): string =>
  `Opened ${title} in ${TERMINAL_APP_LABEL[app]}, in ${folder}.`;
const resumed = ({ app, title }: ResumeResult): string => `Switched to ${title} in ${TERMINAL_APP_LABEL[app]}.`;
/** What a Claude action that went into an open session did. */
const handedOver = (run: Exclude<ClaudeRun, { kind: 'plan' }>, purpose: LaunchPurpose): string =>
  run.kind === 'sent'
    ? `Sent ${LAUNCH_LABEL[purpose]} to ${run.title} in ${TERMINAL_APP_LABEL[run.app]}.`
    : `Switched to ${run.title} and copied the message. Paste the message into Claude in ${TERMINAL_APP_LABEL[run.app]}.`;
/** Where to paste a copied review request: the review channel, when one is set. */
const pasteIn = (channel: string): string => (channel === '' ? 'Paste it in Slack.' : `Paste it in #${channel}.`);

/** The panel a + action on `item` asks in before it runs, or null when it runs at once. */
function panelOf(action: MoreAction, item: IntakeItem): RowPanel | null {
  switch (action.type) {
    case 'mark-ready':
      return { kind: 'ready-confirm', pr: item };
    case 'close-wont-do':
      return { kind: 'wont-do' };
    case 'assign-ticket':
      return { kind: 'assign-to' };
    case 'move-ticket':
      return action.assign ? { kind: 'assign' } : null;
    case 'merge':
    case 'close':
      return { kind: 'pr-confirm', action };
    default:
      return null;
  }
}

interface ItemActionsOptions {
  /** Asks the worker app again which Claude sessions are open, so an item turns to Resume, or back. */
  recheck: () => void;
  /** Intake selects the row an action opens a panel on, and the row next to one that leaves the list. */
  select?: (id: ItemId) => void;
  /** The row the selection moves to when an action takes `entry` out of the list. */
  neighbourOf?: (entry: IntakeEntry) => ItemId | undefined;
}

/**
 * The state behind every item action: the open panel, the item an action runs on, the item whose folder Start or QA is
 * finding, and the line the last action left. `run` runs any action on an item: success closes its panel and shows the
 * line the action returns, if any; failure keeps the panel and shows the error on the item.
 */
export function useItemActions({ recheck, select, neighbourOf }: ItemActionsOptions) {
  const [open, setOpen] = useState<{ itemId: ItemId; panel: RowPanel } | null>(null);
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const [busyId, setBusyId] = useState<ItemId | null>(null);
  const [planningId, setPlanningId] = useState<ItemId | null>(null);

  async function run(entry: IntakeEntry, action: () => Promise<string | null>, thenSelect?: ItemId) {
    if (busyId) return;
    const id = entry.item.id;
    setBusyId(id);
    setNotice(null);
    try {
      const done = await action();
      setOpen(null);
      setNotice(done === null ? null : { itemId: id, tone: 'info', text: done });
      if (thenSelect) select?.(thenSelect);
    } catch (error) {
      setNotice({ itemId: id, tone: 'error', text: errorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Every Claude action (Start, QA, Review, Review Comments): main sends it into the session it belongs in, or finds
   * the folder for a new one, in `app` when given, which the owner confirms. `into`: the item whose open session the
   * row expects it to go to, so the row says it is finding the repo only when it is.
   */
  async function claude(entry: IntakeEntry, purpose: LaunchPurpose, app?: TerminalApp, into: IntakeItem | null = null) {
    if (busyId) return;
    const itemId = entry.item.id;
    const found: { plan?: LaunchPlan } = {};
    if (into === null) setPlanningId(itemId);
    await run(entry, async () => {
      const done = await sagelight.launches.run({ itemId, purpose, ...(app ? { app } : {}) });
      if (done.kind === 'plan') found.plan = done.plan;
      return done.kind === 'plan' ? null : handedOver(done, purpose);
    });
    setPlanningId(null);
    if (found.plan) {
      select?.(itemId);
      setOpen({ itemId, panel: { kind: 'launch', plan: found.plan } });
    }
  }

  /** Opens Claude, then asks the worker app again, so the item turns to Resume. */
  const launched = async (result: Promise<LaunchResult | null>): Promise<string> => {
    const done = await result;
    recheck();
    return done ? opened(done) : NO_FOLDER;
  };

  /**
   * Switches to the Claude session open on `itemId`: the one for `purpose`, else whichever is open. Then asks the worker
   * app again.
   */
  const resume = (entry: IntakeEntry, itemId: ItemId, purpose?: LaunchPurpose) =>
    void run(entry, async () => {
      try {
        return resumed(await sagelight.launches.resume({ itemId, ...(purpose ? { purpose } : {}) }));
      } finally {
        recheck();
      }
    });

  const removeAdded = (entry: IntakeEntry) =>
    void run(
      entry,
      async () => {
        await sagelight.intake.removeAdded(entry.item.id);
        return null;
      },
      neighbourOf?.(entry),
    );

  /** A step along the flow, forward or back, through the Jira API only. */
  const stepTicket = (entry: IntakeEntry, to: FlowStep) =>
    void run(entry, async () => {
      await sagelight.tickets.stepTicket({ itemId: entry.item.id, to });
      return `Moved ${entry.item.externalId} to ${STEP_LABEL[to]}.`;
    });

  const actions: ItemActions = {
    openPanel: (id, panel) => {
      select?.(id);
      setOpen({ itemId: id, panel });
    },
    closePanel: () => setOpen(null),
    primary: (entry, action) => {
      const itemId = entry.item.id;
      if (action.kind === 'launch') void claude(entry, action.purpose);
      else if (action.kind === 'merge') {
        actions.openPanel(itemId, {
          kind: 'pr-confirm',
          action: { type: 'merge', method: action.method },
          // A ticket's linked PR; the item's own PR needs no `pr`, so it leaves the list once merged.
          pr: action.pr.id === itemId ? undefined : action.pr,
        });
      } else if (action.kind === 'mark-ready') {
        actions.openPanel(itemId, { kind: 'ready-confirm', pr: action.pr });
      } else if (action.kind === 'merge-blocked') {
        // Disabled: its hover card says why.
      } else if (action.kind === 'remove') {
        removeAdded(entry);
      } else if (action.kind === 'review-comments') {
        void claude(entry, 'review-comments', undefined, action.into);
      } else {
        resume(entry, itemId, action.purpose);
      }
    },
    more: (entry, action) => {
      // Disabled in the menu: its hint says why.
      if (action.type === 'merge-blocked') return false;
      const next = panelOf(action, entry.item);
      if (next) {
        actions.openPanel(entry.item.id, next);
        return false;
      }
      setOpen(null);
      if (action.type === 'remove') removeAdded(entry);
      else if (action.type === 'resume') resume(entry, entry.item.id, action.purpose);
      else if (action.type === 'copy-review-request') {
        void run(entry, async () => {
          const { channel } = await sagelight.pullRequests.copyReviewRequest({ itemId: entry.item.id });
          return `Copied a review request for ${entry.item.externalId}. ${pasteIn(channel)}`;
        });
      } else if (action.type === 'move-ticket') actions.moveTicket(entry, action.to);
      else if (action.type === 'step-ticket') stepTicket(entry, action.to);
      else if (action.type === 'launch-with') void claude(entry, action.purpose, action.app);
      else if (action.type === 'send') void claude(entry, action.purpose, undefined, action.ticket);
      return true;
    },
    resumeParent: (entry, ticket) => resume(entry, ticket.id),
    confirmLaunch: (entry, plan, choice) => {
      if (choice === 'no') {
        setOpen(null);
        sagelight.launches.discard(plan.token).catch(() => {});
      } else if (choice === 'yes') {
        void run(entry, () => launched(sagelight.launches.launch(plan.token)));
      } else if (typeof choice === 'object') {
        void run(entry, () => launched(sagelight.launches.createProject({ token: plan.token, name: choice.create })));
      } else {
        void run(entry, () => launched(sagelight.launches.launchElsewhere(plan.token)));
      }
    },
    pullRequest: (entry, action, pr) => {
      const target = pr ?? entry.item;
      void run(
        entry,
        async () => {
          const itemId = target.id;
          if (action.type === 'close') {
            const { comment } = action;
            await sagelight.pullRequests.close(comment === undefined ? { itemId } : { itemId, comment });
            return comment === undefined
              ? `Closed ${target.externalId} without merging.`
              : `Closed ${target.externalId} with your comment.`;
          }
          await sagelight.pullRequests.merge({ itemId, method: action.method });
          return `Merged ${target.externalId}.`;
        },
        // The item's own PR leaves the list; a ticket stays where it is.
        pr ? undefined : neighbourOf?.(entry),
      );
    },
    markReady: (entry, pr) =>
      void run(entry, async () => {
        const { channel } = await sagelight.pullRequests.markReady({ itemId: pr.id });
        return `Marked ${pr.externalId} ready and copied a review request message. ${pasteIn(channel)}`;
      }),
    closeWontDo: (entry, comment) =>
      void run(
        entry,
        async () => {
          await sagelight.tickets.closeWontDo({ itemId: entry.item.id, comment });
          return null;
        },
        neighbourOf?.(entry),
      ),
    moveTicket: (entry, to, assignee) =>
      void run(entry, async () => {
        const assign = assignee === undefined ? {} : { assignee: assignee && { accountId: assignee.accountId } };
        await sagelight.tickets.moveTicket({ itemId: entry.item.id, to, ...assign });
        const moved = `Moved ${entry.item.externalId} to ${IDE_STATUS_LABEL[to]}`;
        if (assignee === undefined) return `${moved}.`;
        return assignee ? `${moved} and assigned it to ${assignee.displayName}.` : `${moved} and unassigned it.`;
      }),
    assignTicket: (entry, assignee) =>
      void run(entry, async () => {
        await sagelight.tickets.assignTicket({
          itemId: entry.item.id,
          assignee: assignee && { accountId: assignee.accountId },
        });
        const key = entry.item.externalId;
        return assignee ? `Assigned ${key} to ${assignee.displayName}.` : `Unassigned ${key}.`;
      }),
    sprintPeople: (entry) => sagelight.tickets.sprintPeople({ itemId: entry.item.id }),
    dismissNotice: () => setNotice(null),
  };

  return { open, notice, setNotice, busyId, planningId, run, actions };
}

/** The item actions a view holds, with the state behind them. */
export type ItemActionState = ReturnType<typeof useItemActions>;

interface ItemPanelProps {
  entry: IntakeEntry;
  panel: RowPanel | null;
  busy: boolean;
  actions: ItemActions;
  /** Where the panel sits: under a row, it lines up with the row's text. */
  className?: string;
}

/**
 * The open panel any view shows on an item: the folder to confirm after Start or QA, a merge or close to confirm, Mark
 * Ready for Review, Close Ticket as Won't Do, or who to assign. Nothing for the panels only Intake's rows have.
 */
export function ItemPanel({ entry, panel, busy, actions, className }: ItemPanelProps) {
  const { item } = entry;
  const body = (() => {
    switch (panel?.kind) {
      case 'launch':
        return (
          <LaunchConfirm
            plan={panel.plan}
            busy={busy}
            onChoose={(choice) => actions.confirmLaunch(entry, panel.plan, choice)}
          />
        );
      case 'pr-confirm':
        return (
          <PullRequestConfirm
            item={panel.pr ?? item}
            action={panel.action}
            busy={busy}
            onConfirm={(comment) =>
              actions.pullRequest(
                entry,
                comment === undefined || panel.action.type !== 'close' ? panel.action : { type: 'close', comment },
                panel.pr,
              )
            }
            onCancel={actions.closePanel}
          />
        );
      case 'assign':
        return (
          <AssignPicker
            ticket={item}
            mode="move"
            busy={busy}
            load={() => actions.sprintPeople(entry)}
            onPick={(person) => actions.moveTicket(entry, 'in-qa', person)}
            onCancel={actions.closePanel}
          />
        );
      case 'assign-to':
        return (
          <AssignPicker
            ticket={item}
            mode="assign"
            busy={busy}
            load={() => actions.sprintPeople(entry)}
            onPick={(person) => actions.assignTicket(entry, person)}
            onCancel={actions.closePanel}
          />
        );
      case 'wont-do':
        return (
          <WontDoConfirm
            ticket={item}
            busy={busy}
            onConfirm={(comment) => actions.closeWontDo(entry, comment)}
            onCancel={actions.closePanel}
          />
        );
      case 'ready-confirm':
        return (
          <ReadyConfirm
            pr={panel.pr}
            busy={busy}
            onConfirm={() => actions.markReady(entry, panel.pr)}
            onCancel={actions.closePanel}
          />
        );
      default:
        return null;
    }
  })();
  return body && <div className={className}>{body}</div>;
}

interface ItemNoticeProps {
  notice: RowNotice;
  onDismiss: () => void;
  /** Where the line sits: under a row, it lines up with the row's text. */
  className?: string;
}

/** The line a finished action left on the item, or what went wrong. */
export function ItemNotice({ notice, onDismiss, className = '' }: ItemNoticeProps) {
  return notice.tone === 'error' ? (
    <div className={`pb-2 ${className}`}>
      <InlineError title="That didn't work" message={notice.text} onDismiss={onDismiss} />
    </div>
  ) : (
    <div role="status" className={`flex items-center gap-1.5 pb-1.5 text-micro text-accent-300 ${className}`}>
      <Icon name="check" size={12} />
      {notice.text}
    </div>
  );
}
