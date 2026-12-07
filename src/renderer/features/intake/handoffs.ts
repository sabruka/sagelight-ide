import { HANDOFF_KINDS, type HandoffKind, type IntakeItem } from '@shared/domain';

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
    offeredFor: () => true,
  },
};

export const availableHandoffs = (item: IntakeItem): HandoffKind[] =>
  HANDOFF_KINDS.filter((kind) => HANDOFFS[kind].offeredFor(item));
