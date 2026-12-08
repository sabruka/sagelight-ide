import { useEffect, useSyncExternalStore } from 'react';
import { sagelight } from '../../api';

let current: string | null = null;
const listeners = new Set<() => void>();

/** The pet in the top bar. Settings owns the saved value; this mirrors it, so a pick shows at once. */
export const currentPet = {
  get: (): string | null => current,
  set(pet: string | null): void {
    if (pet === current) return;
    current = pet;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useCurrentPet(): string | null {
  return useSyncExternalStore(currentPet.subscribe, currentPet.get);
}

/** Shows the saved pet. Mount once, at the main window's root. */
export function usePetFromSettings(): void {
  useEffect(() => {
    // A failed load shows no pet; the Settings view reports the failure itself.
    sagelight.settings.get().then(
      (settings) => currentPet.set(settings.pet),
      () => {},
    );
  }, []);
}
