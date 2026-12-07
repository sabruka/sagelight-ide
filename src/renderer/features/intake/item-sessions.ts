// The Claude sessions an Intake row can start: Start, which picks up the ticket, and the hand-offs. Jira tickets only
// for now; a Work tab may bring the other kinds back.

import { HANDOFF_KINDS, type HandoffKind, type IntakeItem } from '@shared/domain';

/** Start runs the owner's pick-up skill on the ticket, so it needs a Jira key. */
export const offersStart = (item: Pick<IntakeItem, 'kind'>): boolean => item.kind === 'jira';

/**
 * The session controls a row shows. Off unless `settings.sessionsEnabled`: sessions are hidden until a Work tab gives
 * them a home, and Start and Hand off are the only ways to open the terminal window.
 */
export const sessionControls = (item: IntakeItem, sessionsEnabled: boolean) => ({
  start: sessionsEnabled && offersStart(item),
  handoffs: sessionsEnabled ? availableHandoffs(item) : [],
});

interface HandoffOption {
  label: string;
  hint: string;
  offeredFor: (item: IntakeItem) => boolean;
}

/** Design §6.12. A new hand-off is one entry here. */
export const HANDOFFS: Record<HandoffKind, HandoffOption> = {
  investigate: {
    label: 'Investigate it',
    hint: 'Read-only session in the repo folder; reports findings',
    offeredFor: offersStart,
  },
};

export const availableHandoffs = (item: IntakeItem): HandoffKind[] =>
  HANDOFF_KINDS.filter((kind) => HANDOFFS[kind].offeredFor(item));
