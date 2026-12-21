// Links in a Workspace terminal open in the browser on Cmd+click (Ctrl+click off macOS), as in iTerm and VS Code.

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);

/** True when the click asks to follow the link: Cmd on macOS, Ctrl elsewhere. A plain click selects text. */
export const followsLink = (event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>, mac = isMac): boolean =>
  mac ? event.metaKey : event.ctrlKey;

/**
 * Opens a web link in the browser: main's window-open handler hands http(s) links to the desktop and opens no window.
 * Anything else is dropped.
 */
export function openLink(event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>, uri: string, mac = isMac): void {
  if (!followsLink(event, mac) || !/^https?:\/\//i.test(uri)) return;
  window.open(uri, '_blank', 'noopener');
}
