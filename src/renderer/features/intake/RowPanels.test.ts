import { describe, expectTypeOf, it } from 'vitest';
import type { SprintPerson } from '@shared/domain';
import type { AssignPicker } from './RowPanels';

type Props = Parameters<typeof AssignPicker>[0];

describe('AssignPicker', () => {
  it('takes no undefined pick in assign mode, which has no way to leave the assignee alone', () => {
    expectTypeOf<Extract<Props, { mode: 'assign' }>['onPick']>().toEqualTypeOf<(person: SprintPerson | null) => void>();
    expectTypeOf<Extract<Props, { mode: 'move' }>['onPick']>().toEqualTypeOf<
      (person: SprintPerson | null | undefined) => void
    >();
  });
});
