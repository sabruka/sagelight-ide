import { useEffect, useSyncExternalStore } from 'react';
import type { ThemeId } from '@shared/domain';
import { sagelight } from '../api';

let current: ThemeId = 'default';
const listeners = new Set<() => void>();

/** The theme on screen. Settings owns the saved value; this mirrors it for <html>, the terminals and Settings. */
export const currentTheme = {
  get: (): ThemeId => current,
  set(theme: ThemeId): void {
    if (theme === current) return;
    current = theme;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useCurrentTheme(): ThemeId {
  return useSyncExternalStore(currentTheme.subscribe, currentTheme.get);
}

/** Loads the saved theme and keeps `<html data-theme>` on the current one. Mount once, in App. */
export function useThemeFromSettings(): void {
  const theme = useCurrentTheme();

  useEffect(() => {
    // A failed load keeps the default; the Settings view reports the failure itself.
    sagelight.settings.get().then(
      (settings) => currentTheme.set(settings.theme),
      () => {},
    );
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
}
