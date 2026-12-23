import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { IntakeItem, LaunchPlan, LaunchPurpose, SprintPerson } from '@shared/domain';
import { STEP_LABEL, type MoveTarget } from '@shared/statuses';
import { Button } from '../../ui/Button';
import { HoverCard } from '../../ui/HoverCard';
import { Icon, type IconName } from '../../ui/Icon';
import { Kbd } from '../../ui/Kbd';
import { Menu, type MenuItem } from '../../ui/Menu';
import { Popover } from '../../ui/Popover';
import { formatWhen } from '../../ui/time';
import { LAUNCH_LABEL, TERMINAL_APP_LABEL, type MoreAction } from './item-launch';
import { confirmQuestion, markReadyQuestion, MERGE_METHOD_PRESENTATION, type PullRequestAction } from './merge';
import { SNOOZE_PRESETS, snoozeUntilDate } from './snooze';

interface ReasonInputProps {
  icon: IconName;
  label: string;
  placeholder: string;
  required: boolean;
  hints: ReactNode;
  /** `shift` is true when the owner held Shift on Enter. */
  onSubmit: (reason: string, shift: boolean) => void;
  onCancel: () => void;
}

/** One-line reason field under a row. Enter submits, Shift+Enter submits with Shift, Escape cancels. */
export function ReasonInput({ icon, label, placeholder, required, hints, onSubmit, onCancel }: ReasonInputProps) {
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const missing = required && reason.trim() === '';

  const submit = (shift: boolean) => {
    setTried(true);
    if (!missing) onSubmit(reason.trim(), shift);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      submit(event.shiftKey);
    }
  };

  return (
    <div className="flex items-center gap-2 pt-1 pb-1.5 pl-7" onClick={(event) => event.stopPropagation()}>
      <Icon name={icon} size={13} className="text-accent-300" />
      <input
        autoFocus
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => reason.trim() === '' && onCancel()}
        aria-label={label}
        aria-invalid={tried && missing}
        placeholder={placeholder}
        className="h-6 min-w-0 flex-1 rounded bg-canvas px-2 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500 aria-invalid:ring-bad/60"
      />
      {tried && missing ? (
        <span className="text-micro text-bad">A reason is required</span>
      ) : (
        <span className="flex shrink-0 items-center gap-1.5 text-micro text-fg-faint">{hints}</span>
      )}
    </div>
  );
}

export const BUMP_HINTS = (direction: 'up' | 'down') => (
  <>
    <Kbd>↵</Kbd> one place <Kbd>⇧↵</Kbd> to the {direction === 'up' ? 'top' : 'bottom'} <Kbd>Esc</Kbd>
  </>
);

export const PARK_HINTS = (
  <>
    <Kbd>↵</Kbd> park <Kbd>Esc</Kbd>
  </>
);

/** `YYYY-MM-DD` for a local date, as `<input type="date">` wants it. */
const dayValue = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

interface SnoozeMenuProps {
  open: boolean;
  disabled: boolean;
  now: Date;
  onToggle: () => void;
  onClose: () => void;
  onSnooze: (until: Date) => void;
}

export function SnoozeMenu({ open, disabled, now, onToggle, onClose, onSnooze }: SnoozeMenuProps) {
  const [day, setDay] = useState('');
  const picked = snoozeUntilDate(day, now);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (picked) onSnooze(picked);
  };

  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={
        <Button
          variant="ghost"
          icon="clock"
          aria-label="Snooze"
          title="Snooze (s)"
          aria-expanded={open}
          disabled={disabled}
          onClick={onToggle}
        />
      }
    >
      <Menu
        label="Snooze until"
        items={SNOOZE_PRESETS.map((preset) => ({
          id: preset.id,
          label: preset.label,
          hint: formatWhen(preset.until(now), now),
          icon: 'clock',
          onSelect: () => onSnooze(preset.until(new Date())),
        }))}
      >
        <form onSubmit={submit} className="mt-1 flex items-center gap-1.5 border-t border-line-soft px-1 pt-1.5 pb-0.5">
          <input
            type="date"
            aria-label="Snooze until a day"
            min={dayValue(tomorrow)}
            value={day}
            onChange={(event) => setDay(event.target.value)}
            className="h-6 flex-1 rounded bg-canvas px-1.5 text-meta text-fg ring-1 ring-line outline-none focus:ring-accent-500"
          />
          <Button type="submit" disabled={!picked} title="Snooze until 9:00 AM that day">
            Snooze
          </Button>
        </form>
      </Menu>
    </Popover>
  );
}

const MOVE_LABEL: Record<MoveTarget, string> = {
  'in-review': 'Move Ticket to In Review',
  'in-qa': 'Move to In QA',
  done: 'Close Ticket as Done',
};

/** Resume under the +, named for what the session was opened for when that is not the row's own work. */
const RESUME_LABEL: Record<LaunchPurpose, string> = {
  'pick-up': 'Resume',
  qa: 'Resume',
  review: 'Resume Review',
  'review-comments': 'Resume Review Comments',
};

/** Why a flow step is greyed out. */
const REQUIRES_JIRA_API = 'Requires Jira API setup (Settings → Jira)';

/** How a + action reads in a menu: its label, what it does, and its icon. */
export const moreActionItem = (action: MoreAction): Omit<MenuItem, 'onSelect'> => {
  switch (action.type) {
    case 'merge':
      return {
        id: action.method,
        label: MERGE_METHOD_PRESENTATION[action.method].label,
        hint: MERGE_METHOD_PRESENTATION[action.method].hint,
      };
    case 'merge-blocked':
      return {
        id: 'merge-blocked',
        label: 'Merge',
        hint: `Can't merge: ${action.reason}`,
        icon: 'merge',
        disabled: true,
      };
    case 'mark-ready':
      return {
        id: 'mark-ready',
        label: 'Mark Ready for Review',
        hint: 'Marks it ready on GitHub and copies a review request message',
        icon: 'play',
      };
    case 'copy-review-request':
      return {
        id: 'copy-review-request',
        label: 'Copy Review Request Message',
        hint: 'Copies a link to the PR, to paste in Slack',
      };
    case 'close':
      return {
        id: 'close',
        label: 'Close without merging',
        hint: 'Keeps the branch; reopen it on GitHub',
        icon: 'x',
        danger: true,
      };
    case 'move-ticket':
      if (action.assign) {
        return {
          id: `move-to-${action.to}-assign`,
          label: 'Move to In QA and Assign',
          hint: 'Moves it in Jira and hands it to someone on the sprint board',
          icon: 'send',
        };
      }
      return {
        id: `move-to-${action.to}`,
        label: MOVE_LABEL[action.to],
        hint: action.to === 'done' ? 'Moves it to Done in Jira' : 'Moves it in Jira',
        icon: 'send',
      };
    case 'step-ticket':
      return {
        id: `step-to-${action.to}`,
        label: `${action.back ? 'Move back to' : 'Move to'} ${STEP_LABEL[action.to]}`,
        hint: action.needsApi ? REQUIRES_JIRA_API : 'Moves it in Jira',
        icon: 'send',
        ...(action.needsApi && { disabled: true }),
      };
    case 'assign-ticket':
      return {
        id: 'assign-ticket',
        label: 'Assign To…',
        hint: 'Hands it to someone on the sprint board, or to nobody',
        icon: 'user',
      };
    case 'close-wont-do':
      return {
        id: 'close-wont-do',
        label: "Close Ticket as Won't Do",
        hint: 'Posts your comment on it in Jira, then closes it',
        icon: 'x',
        danger: true,
      };
    case 'launch-with':
      return {
        id: `launch-with-${action.app}`,
        label: `${LAUNCH_LABEL[action.purpose]} with ${TERMINAL_APP_LABEL[action.app]}`,
        hint:
          action.purpose === 'review'
            ? 'Opens Claude there to review it; it posts nothing to GitHub until you say so'
            : 'Opens Claude there this time; Settings keeps your default',
        icon: 'terminal',
      };
    case 'send':
      return {
        id: `send-${action.purpose}`,
        label: `${LAUNCH_LABEL[action.purpose]} in ${action.ticket.externalId}'s Session`,
        hint: `Sends it to the Claude session open on ${action.ticket.externalId} as your next message`,
        icon: 'play',
      };
    case 'resume':
      return {
        id: 'resume',
        label: RESUME_LABEL[action.purpose],
        hint: 'Switches to the Claude session open on it',
        icon: 'play',
      };
    case 'remove':
      return {
        id: 'remove',
        label: 'Remove from Intake',
        hint: 'Unpins it; it stays if a source still returns it',
        icon: 'x',
      };
  }
};

interface MoreMenuProps {
  actions: readonly MoreAction[];
  open: boolean;
  disabled: boolean;
  /** An action picked here is running: the + spins in place of its plus. */
  pending?: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (action: MoreAction) => void;
}

/** The + joined to the primary: the row's other actions. Disabled, saying so on hover, when there are none. */
export function MoreMenu({ actions, open, disabled, pending = false, onToggle, onClose, onPick }: MoreMenuProps) {
  const plus = 'rounded-l-none';
  if (actions.length === 0) {
    return (
      <HoverCard content="No other actions yet" align="end">
        <Button
          icon="plus"
          aria-label="More actions"
          aria-disabled="true"
          className={`${plus} cursor-default opacity-40`}
        />
      </HoverCard>
    );
  }
  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={
        <Button
          icon={pending ? 'refresh' : 'plus'}
          spinning={pending}
          aria-label="More actions"
          aria-busy={pending || undefined}
          title={pending ? 'Working…' : 'More actions'}
          aria-expanded={open}
          disabled={disabled}
          onClick={onToggle}
          className={plus}
        />
      }
    >
      <Menu
        label="More actions"
        items={actions.map((action) => ({ ...moreActionItem(action), onSelect: () => onPick(action) }))}
      />
    </Popover>
  );
}

interface ConfirmBarProps {
  /** The group's name: "Confirm merge". */
  label: string;
  question: string;
  busyLabel: string;
  icon: IconName;
  variant: 'primary' | 'danger';
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The second step of a write under the row: the question, Confirm and Cancel. Enter confirms, Escape cancels. */
function ConfirmBar({ label, question, busyLabel, icon, variant, busy, onConfirm, onCancel }: ConfirmBarProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter' && event.repeat) {
      // The Enter that opened the confirm, held down, must not confirm too.
      event.preventDefault();
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      className="flex items-center gap-2 pt-1 pb-1.5"
    >
      <Icon name={icon} size={13} className={variant === 'danger' ? 'text-bad' : 'text-accent-300'} />
      <span className="min-w-0 truncate text-meta text-fg-strong">{question}</span>
      <Button variant={variant} autoFocus icon={busy ? 'refresh' : 'check'} spinning={busy} onClick={onConfirm}>
        {busy ? busyLabel : 'Confirm'}
      </Button>
      <Button disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

const CONFIRM_PRESENTATION: Record<
  PullRequestAction['type'],
  { label: string; busyLabel: string; icon: IconName; variant: 'primary' | 'danger' }
> = {
  merge: { label: 'Confirm merge', busyLabel: 'Merging…', icon: 'merge', variant: 'primary' },
  close: { label: 'Confirm close', busyLabel: 'Closing…', icon: 'x', variant: 'danger' },
};

interface PullRequestConfirmProps {
  item: IntakeItem;
  action: PullRequestAction;
  busy: boolean;
  /** `comment`: what the owner wrote to close the PR with; absent for a merge or a plain close. */
  onConfirm: (comment?: string) => void;
  onCancel: () => void;
}

/** The second step of a merge or close. */
export function PullRequestConfirm({ item, action, onConfirm, ...rest }: PullRequestConfirmProps) {
  const question = confirmQuestion(item, action);
  if (action.type === 'close') return <CloseConfirm question={question} onConfirm={onConfirm} {...rest} />;
  return <ConfirmBar {...CONFIRM_PRESENTATION.merge} question={question} onConfirm={() => onConfirm()} {...rest} />;
}

interface CloseConfirmProps {
  question: string;
  busy: boolean;
  onConfirm: (comment?: string) => void;
  onCancel: () => void;
}

/**
 * The second step of Close without merging: Close PR, Close PR with Comment and Cancel. Close PR with Comment first
 * asks for the comment, then closes with it; Cmd/Ctrl+Enter sends it. Escape cancels either way.
 */
function CloseConfirm({ question, busy, onConfirm, onCancel }: CloseConfirmProps) {
  const [writing, setWriting] = useState(false);
  const [comment, setComment] = useState('');
  const { label, busyLabel, icon } = CONFIRM_PRESENTATION.close;
  const ready = comment.trim() !== '' && !busy;
  const send = () => ready && onConfirm(comment.trim());
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter' && event.repeat) {
      // The Enter that opened the confirm, held down, must not confirm too.
      event.preventDefault();
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      className="grid gap-1.5 pt-1 pb-1.5"
    >
      <div className="flex items-center gap-2">
        <Icon name={icon} size={13} className="text-bad" />
        <span className="min-w-0 truncate text-meta text-fg-strong">{question}</span>
        {!writing && (
          <Button
            variant="danger"
            autoFocus
            icon={busy ? 'refresh' : 'check'}
            spinning={busy}
            onClick={() => onConfirm()}
          >
            {busy ? busyLabel : 'Close PR'}
          </Button>
        )}
        {!writing && (
          <Button disabled={busy} onClick={() => setWriting(true)}>
            Close PR with Comment
          </Button>
        )}
        {!writing && (
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {writing && (
        <>
          <textarea
            autoFocus
            rows={3}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                send();
              }
            }}
            aria-label="Closing comment"
            placeholder="Why you're closing it. GitHub posts this on the PR."
            className="min-w-0 resize-y rounded bg-canvas px-2 py-1 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500"
          />
          <div className="flex items-center gap-2">
            <Button variant="danger" disabled={!ready} icon={busy ? 'refresh' : 'check'} spinning={busy} onClick={send}>
              {busy ? busyLabel : 'Close PR with Comment'}
            </Button>
            <Button disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <span className="flex items-center gap-1 text-micro text-fg-faint">
              <Kbd>⌘</Kbd>
              <Kbd>↵</Kbd> closes
            </span>
          </div>
        </>
      )}
    </div>
  );
}

interface WontDoConfirmProps {
  ticket: IntakeItem;
  busy: boolean;
  onConfirm: (comment: string) => void;
  onCancel: () => void;
}

/**
 * Close Ticket as Won't Do: asks for the comment Jira posts on the ticket before closing it. The comment is required;
 * Cmd/Ctrl+Enter sends it, Escape cancels.
 */
export function WontDoConfirm({ ticket, busy, onConfirm, onCancel }: WontDoConfirmProps) {
  const [comment, setComment] = useState('');
  const ready = comment.trim() !== '' && !busy;
  const send = () => ready && onConfirm(comment.trim());

  return (
    <div
      role="group"
      aria-label="Close Ticket as Won't Do"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onCancel();
      }}
      onClick={(event) => event.stopPropagation()}
      className="grid gap-1.5 pt-1 pb-1.5"
    >
      <div className="flex items-center gap-2">
        <Icon name="x" size={13} className="text-bad" />
        <span className="min-w-0 truncate text-meta text-fg-strong">{`Close ${ticket.externalId} as Won't Do?`}</span>
      </div>
      <textarea
        autoFocus
        rows={3}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            send();
          }
        }}
        aria-label="Comment for Jira"
        placeholder="Why it won't be done. Posted on the ticket before it closes."
        className="min-w-0 resize-y rounded bg-canvas px-2 py-1 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500"
      />
      <div className="flex items-center gap-2">
        <Button variant="danger" disabled={!ready} icon={busy ? 'refresh' : 'check'} spinning={busy} onClick={send}>
          {busy ? 'Closing…' : "Close as Won't Do"}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <span className="flex items-center gap-1 text-micro text-fg-faint">
          <Kbd>⌘</Kbd>
          <Kbd>↵</Kbd> closes
        </span>
      </div>
    </div>
  );
}

interface ReadyConfirmProps {
  pr: IntakeItem;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The second step of Mark Ready for Review. */
export function ReadyConfirm({ pr, ...rest }: ReadyConfirmProps) {
  return (
    <ConfirmBar
      label="Confirm mark ready"
      question={markReadyQuestion(pr)}
      busyLabel="Marking ready…"
      icon="check"
      variant="primary"
      {...rest}
    />
  );
}

/** `create` makes the multi-repo project folder of that name and opens Claude there. */
export type LaunchChoice = 'yes' | 'select-path' | 'no' | { create: string };

interface LaunchConfirmProps {
  plan: LaunchPlan;
  busy: boolean;
  onChoose: (choice: LaunchChoice) => void;
}

/**
 * The folder check after Start or QA, under the row: "Open Claude in ~/git/web?" Yes opens it, Select Path
 * picks another folder and opens that, No drops it. Enter says yes, Escape says no. When the item needs several repos
 * and no project folder links them yet, it offers to create one under a name the owner types; Enter creates it.
 */
export function LaunchConfirm({ plan, busy, onChoose }: LaunchConfirmProps) {
  const app = TERMINAL_APP_LABEL[plan.app];
  const creating = plan.folder === null && plan.project?.canCreate === true;
  const [name, setName] = useState('');
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onChoose('no');
    } else if (event.key === 'Enter' && event.repeat) {
      // The Enter that pressed Start, held down, must not say yes too.
      event.preventDefault();
    }
  };
  const question = creating
    ? `${plan.why} Create one?`
    : plan.folderLabel === null
      ? `No repo found for ${plan.title}.`
      : `Open Claude in ${plan.folderLabel}?`;
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && name.trim() !== '') onChoose({ create: name.trim() });
  };

  return (
    <div
      role="group"
      aria-label="Confirm the folder"
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      className="grid gap-0.5 pt-1 pb-1.5"
    >
      <div className="flex items-center gap-2">
        <Icon name="folder" size={13} className="shrink-0 text-accent-300" />
        <span className="selectable min-w-0 truncate text-meta text-fg-strong" title={plan.folder ?? undefined}>
          {question}
        </span>
        {plan.folder !== null && (
          <Button
            variant="primary"
            autoFocus
            icon={busy ? 'refresh' : 'check'}
            spinning={busy}
            title={`Open Claude there in ${app}`}
            onClick={() => onChoose('yes')}
          >
            {busy ? 'Opening…' : 'Yes'}
          </Button>
        )}
        <Button
          icon="folder"
          autoFocus={plan.folder === null && !creating}
          disabled={busy}
          title={`Pick a folder and open Claude there in ${app}`}
          onClick={() => onChoose('select-path')}
        >
          Select Path
        </Button>
        <Button disabled={busy} onClick={() => onChoose('no')}>
          No
        </Button>
      </div>
      {creating ? (
        <form onSubmit={create} className="flex items-center gap-1.5 pl-5">
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Project folder name"
            placeholder="Project folder name"
            spellCheck={false}
            className="h-6 w-56 min-w-0 rounded bg-canvas px-2 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500"
          />
          <Button
            type="submit"
            variant="primary"
            icon={busy ? 'refresh' : 'plus'}
            spinning={busy}
            disabled={name.trim() === ''}
            title={`Create the folder, link ${plan.project?.needed.join(' and ') ?? 'the repos'} in it, and open Claude there in ${app}`}
          >
            {busy ? 'Creating…' : 'Create'}
          </Button>
        </form>
      ) : (
        <span className="pl-5 text-micro text-fg-faint">{plan.why}</span>
      )}
    </div>
  );
}

interface AssignPickerBase {
  ticket: IntakeItem;
  busy: boolean;
  /** Reads who is on the ticket's sprint board. */
  load: () => Promise<SprintPerson[]>;
  onCancel: () => void;
}

type AssignPickerProps = AssignPickerBase &
  (
    | {
        /** Move to In QA and Assign. */
        mode: 'move';
        /**
         * Hands the ticket to `person`, or to nobody when null (Unassigned). Undefined: Move to In QA without assigning,
         * which leaves the assignee as it is.
         */
        onPick: (person: SprintPerson | null | undefined) => void;
      }
    | {
        /** Assign To…, which leaves the status alone. */
        mode: 'assign';
        /** Hands the ticket to `person`, or to nobody when null (Unassigned). */
        onPick: (person: SprintPerson | null) => void;
      }
  );

/**
 * Move to In QA and Assign, or Assign To…: offers Unassigned, then reads the ticket's sprint board and offers everyone
 * on it. Moving also offers Move to In QA without assigning, for someone who is not on the board. A filter narrows a
 * long board. Cancel takes the focus, so a stray Enter writes nothing; Escape cancels.
 */
export function AssignPicker(props: AssignPickerProps) {
  const { ticket, busy, load, onCancel } = props;
  const [people, setPeople] = useState<SprintPerson[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    let live = true;
    load().then(
      (found) => live && setPeople(found),
      (cause: unknown) => live && setFailure(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      live = false;
    };
    // Read the board once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const needle = filter.trim().toLowerCase();
  const shown = (people ?? []).filter((person) => person.displayName.toLowerCase().includes(needle));
  const moving = props.mode === 'move';
  const long = people !== null && people.length > 6;

  return (
    <div
      role="group"
      aria-label={moving ? 'Move to In QA and Assign' : 'Assign To…'}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onCancel();
      }}
      onClick={(event) => event.stopPropagation()}
      className="grid gap-1.5 pt-1 pb-1.5"
    >
      <div className="flex items-center gap-2">
        <Icon name={moving ? 'send' : 'user'} size={13} className="text-accent-300" />
        <span className="min-w-0 truncate text-meta text-fg-strong">
          {moving ? `Move ${ticket.externalId} to In QA and assign it to:` : `Assign ${ticket.externalId} to:`}
        </span>
      </div>
      {people === null && failure === null && (
        <span className="flex items-center gap-1.5 text-meta text-fg-muted">
          <Icon name="refresh" size={12} className="animate-spin" /> Reading the sprint board…
        </span>
      )}
      {failure !== null && <span className="text-meta text-bad">{failure}</span>}
      {long && (
        <input
          autoFocus
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          aria-label="Filter the sprint board"
          placeholder="Filter by name"
          className="w-56 rounded bg-canvas px-2 py-1 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500"
        />
      )}
      <ul aria-label="Sprint board" className="flex flex-wrap gap-1.5">
        <li>
          <Button disabled={busy} onClick={() => props.onPick(null)}>
            Unassigned
          </Button>
        </li>
        {shown.map((person) => (
          <li key={person.accountId}>
            <Button disabled={busy} onClick={() => props.onPick(person)}>
              {person.displayName}
            </Button>
          </li>
        ))}
        {people?.length === 0 && <li className="text-meta text-fg-muted">Nobody is assigned on the sprint board.</li>}
      </ul>
      <div className="flex items-center gap-2">
        {props.mode === 'move' && (
          <Button
            variant="primary"
            disabled={busy}
            icon={busy ? 'refresh' : 'send'}
            spinning={busy}
            onClick={() => props.onPick(undefined)}
          >
            {busy ? 'Moving…' : 'Move to In QA without assigning'}
          </Button>
        )}
        <Button autoFocus disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
