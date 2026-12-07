import { HANDOFF_KINDS, type HandoffKind, type IntakeItem } from '@shared/domain';
import { readCi } from './metadata';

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
  review: {
    label: 'Review it',
    hint: 'Fresh worktree on the PR branch; may run tests, never posts',
    offeredFor: (item) => item.kind === 'github-pr',
  },
  'fix-checks': {
    label: 'Try to get checks passing',
    hint: 'Fresh worktree; may edit and run tests locally, never pushes',
    offeredFor: (item) => item.kind === 'github-pr' && readCi(item.metadata) === 'failing',
  },
};

export const availableHandoffs = (item: IntakeItem): HandoffKind[] =>
  HANDOFF_KINDS.filter((kind) => HANDOFFS[kind].offeredFor(item));
