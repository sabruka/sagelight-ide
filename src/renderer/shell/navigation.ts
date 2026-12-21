/** The top bar tabs, in order. Cmd/Ctrl+digit opens the tab at that position. */
export const VIEW_IDS = ['intake', 'workspace', 'planning', 'factory', 'maintenance', 'settings'] as const;
export type ViewId = (typeof VIEW_IDS)[number];

/** What the shell gives every view. */
export interface ViewProps {
  navigate: (view: ViewId) => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);

/** "⌘1" on macOS, "Ctrl+1" elsewhere. */
export const viewShortcut = (index: number): string => `${isMac ? '⌘' : 'Ctrl+'}${index + 1}`;

/** The view a Cmd/Ctrl+digit press selects, or null. */
export function viewForKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>): ViewId | null {
  if (event.altKey || !(isMac ? event.metaKey : event.ctrlKey)) return null;
  return VIEW_IDS[Number(event.key) - 1] ?? null;
}
