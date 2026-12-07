import { useEffect, useState } from 'react';
import { FOCUS_IDS, type FocusId } from '@shared/domain';
import { sagelight } from '../../api';
import { errorMessage } from '../../ui/remote';

export interface FocusError {
  action: 'load' | 'save';
  message: string;
}

/**
 * The owner's focus selection, stored in settings so it survives a restart. `focus` is null until it loads; a failed
 * load leaves no focus selected and reports why. A toggle shows at once and reverts if saving fails.
 */
export function useFocus() {
  const [focus, setFocus] = useState<readonly FocusId[] | null>(null);
  const [error, setError] = useState<FocusError | null>(null);

  useEffect(() => {
    let live = true;
    sagelight.settings.get().then(
      (settings) => live && setFocus((current) => current ?? settings.focus),
      (failure: unknown) => {
        if (!live) return;
        setFocus((current) => current ?? []);
        setError({ action: 'load', message: errorMessage(failure) });
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const toggle = (id: FocusId) => {
    const before = focus ?? [];
    const next = FOCUS_IDS.filter((candidate) => (candidate === id) !== before.includes(candidate));
    setFocus(next);
    setError(null);
    sagelight.settings.update({ focus: next }).catch((failure: unknown) => {
      setFocus(before);
      setError({ action: 'save', message: errorMessage(failure) });
    });
  };

  return { focus, toggle, error, dismissError: () => setError(null) };
}
