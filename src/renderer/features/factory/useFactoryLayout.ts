import { useEffect, useState } from 'react';
import { DEFAULT_FACTORY_LAYOUT, FACTORY_STEPS, type FactoryLayout } from '@shared/factory';
import { sagelight } from '../../api';
import { errorMessage } from '../../ui/remote';

/**
 * Where each of the Factory's areas sits, from settings. Null until settings load; a failed load lays the Factory out
 * as it starts. `save` shows a layout at once and keeps it; a failed save says why and keeps showing it.
 */
export function useFactoryLayout() {
  const [layout, setLayout] = useState<FactoryLayout | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    sagelight.settings.get().then(
      (settings) => live && setLayout((current) => current ?? settings.factoryLayout),
      () => live && setLayout((current) => current ?? DEFAULT_FACTORY_LAYOUT),
    );
    return () => {
      live = false;
    };
  }, []);

  const save = (next: FactoryLayout) => {
    setLayout(next);
    setError(null);
    sagelight.settings.update({ factoryLayout: next }).catch((failure: unknown) => setError(errorMessage(failure)));
  };

  return { layout, save, error, dismissError: () => setError(null) };
}

/** Every area is where the Factory starts it. */
export const isDefaultLayout = (layout: FactoryLayout): boolean =>
  FACTORY_STEPS.every(
    (step) => layout[step].x === DEFAULT_FACTORY_LAYOUT[step].x && layout[step].y === DEFAULT_FACTORY_LAYOUT[step].y,
  );
