import type { IntakeEntry } from '@shared/domain';
import { Icon } from '../../ui/Icon';
import { Menu, type MenuItem } from '../../ui/Menu';
import { ItemNotice, ItemPanel, type ItemActionState } from '../intake/item-actions';
import { primaryHint, primaryPresentation, type MoreAction, type PrimaryAction } from '../intake/item-launch';
import { moreActionItem } from '../intake/RowPanels';
import type { FactoryTask } from './scene';

/** One of a task's Intake entries, with what its row in Intake offers: its primary, and the actions under its +. */
export interface Member {
  entry: IntakeEntry;
  primary: PrimaryAction | null;
  more: readonly MoreAction[];
}

interface TaskMenuProps {
  task: FactoryTask;
  members: readonly Member[];
  /** The Factory's item actions: one runs at a time, across every task. */
  actions: ItemActionState;
  /** Shows the entry's row in Intake. */
  onShow: (entry: IntakeEntry) => void;
}

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A task's actions, as its rows in Intake offer them: each entry's primary, then its + actions, then Show in Intake.
 * A ticket and its PRs get a section each, the ticket first. An action that asks first (the folder after Start, a
 * merge, Won't Do, Assign…) shows its panel in the menu's place; one running shows a spinner, and its result or error
 * shows underneath.
 */
export function TaskMenu({ task, members, actions: state, onShow }: TaskMenuProps) {
  const { open, notice, busyId, planningId, actions } = state;
  const ids = members.map((member) => member.entry.item.id);
  const asking = members.find((member) => member.entry.item.id === open?.itemId);
  const running = busyId !== null && ids.includes(busyId);

  const items = members.flatMap(({ entry, primary, more }): MenuItem[] => {
    const id = (action: string) => `${entry.item.id}:${action}`;
    const lead: MenuItem[] = [];
    if (primary) {
      const { label, icon } = primaryPresentation(primary, entry.item);
      const blocked = primary.kind === 'merge-blocked';
      lead.push({
        id: id('primary'),
        label,
        icon,
        hint: blocked ? `Can't merge: ${primary.reason}` : sentence(primaryHint(primary, entry.item)),
        ...(blocked && { disabled: true }),
        onSelect: () => actions.primary(entry, primary),
      });
    }
    const rest = more.map((action) => {
      const item = moreActionItem(action);
      return { ...item, id: id(item.id), onSelect: () => void actions.more(entry, action) };
    });
    const show: MenuItem = {
      id: id('show-in-intake'),
      label: 'Show in Intake',
      hint: 'Selects its row in Intake',
      icon: 'chevron-right',
      onSelect: () => onShow(entry),
    };
    const section = [...lead, ...rest, show];
    // A ticket gathered with its PRs: each entry's actions under its key.
    return members.length > 1 ? [{ ...section[0]!, section: entry.item.externalId }, ...section.slice(1)] : section;
  });

  return (
    <div className="flex flex-col">
      {asking && open ? (
        <ItemPanel
          entry={asking.entry}
          panel={open.panel}
          busy={busyId === asking.entry.item.id}
          actions={actions}
          className="px-1.5"
        />
      ) : (
        <Menu label={`Actions for ${task.name}`} items={items} />
      )}
      {running && !asking && (
        <p role="status" className="flex items-center gap-1.5 px-2 pt-1.5 pb-1 text-micro text-fg-muted">
          <Icon name="refresh" size={12} className="animate-spin" />
          {planningId !== null ? 'Finding the repo…' : 'Working…'}
        </p>
      )}
      {notice && ids.includes(notice.itemId) && (
        <ItemNotice notice={notice} onDismiss={actions.dismissNotice} className="px-2 pt-1.5" />
      )}
    </div>
  );
}
