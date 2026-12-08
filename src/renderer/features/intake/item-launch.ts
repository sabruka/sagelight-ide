// What an Intake row can open Claude on: Start, which picks the item up, and the hand-offs. Main checks the same
// rules (launch-service.ts) before it plans anything.

import { HANDOFF_KINDS, type HandoffKind, type IntakeItem, type TerminalApp } from '@shared/domain';

/** Start runs the owner's pick-up skill on a Jira ticket, or Claude's own prompt on a Slack message. */
export const offersStart = (item: Pick<IntakeItem, 'kind'>): boolean => item.kind === 'jira' || item.kind === 'slack';

interface HandoffOption {
  label: string;
  hint: string;
  offeredFor: (item: IntakeItem) => boolean;
}

/** Design §6.12. A new hand-off is one entry here. */
export const HANDOFFS: Record<HandoffKind, HandoffOption> = {
  investigate: {
    label: 'Investigate it',
    hint: 'Read-only Claude session in the repo; reports findings',
    offeredFor: (item) => item.kind === 'jira',
  },
};

export const availableHandoffs = (item: IntakeItem): HandoffKind[] =>
  HANDOFF_KINDS.filter((kind) => HANDOFFS[kind].offeredFor(item));

export const TERMINAL_APP_LABEL: Record<TerminalApp, string> = { iterm: 'iTerm', herdr: 'Herdr' };
