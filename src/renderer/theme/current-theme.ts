import { useEffect, useSyncExternalStore } from 'react';
import { THEME_IDS, type ThemeId } from '@shared/domain';
import { sagelight } from '../api';

/** The last theme shown. A launch paints it from the first frame, then settings, the source of truth, confirm it. */
const LAST_SHOWN_KEY = 'sagelight:last-theme';

const isThemeId = (value: unknown): value is ThemeId => (THEME_IDS as readonly unknown[]).includes(value);

function show(theme: ThemeId): void {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(LAST_SHOWN_KEY, theme);
}

let current: ThemeId = ((last) => (isThemeId(last) ? last : 'default'))(localStorage.getItem(LAST_SHOWN_KEY));
show(current);

const listeners = new Set<() => void>();

/** The theme on screen, on `<html data-theme>`. Settings owns the saved value; this mirrors it. */
export const currentTheme = {
  get: (): ThemeId => current,
  set(theme: ThemeId): void {
    if (theme === current) return;
    current = theme;
    show(theme);
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

// Settings lives in the main window; the terminal window follows its theme through the shared last-shown key.
window.addEventListener('storage', (event) => {
  if (event.key === LAST_SHOWN_KEY && isThemeId(event.newValue)) currentTheme.set(event.newValue);
});

export function useCurrentTheme(): ThemeId {
  return useSyncExternalStore(currentTheme.subscribe, currentTheme.get);
}

/** Shows the saved theme. Mount once per window, at its root. */
export function useThemeFromSettings(): void {
  useEffect(() => {
    // A failed load keeps the theme on screen; the Settings view reports the failure itself.
    sagelight.settings.get().then(
      (settings) => currentTheme.set(settings.theme),
      () => {},
    );
  }, []);
}
