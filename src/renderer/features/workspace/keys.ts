// Keystrokes a Workspace terminal sends differently from xterm.js.

/**
 * xterm sends Shift+Enter as a plain Enter, which submits. Claude Code takes ESC then Enter (what Option+Enter sends) as a
 * new line, so Shift+Enter alone sends that. True for every event of the keystroke, so xterm sends nothing of its own.
 */
export const isShiftEnter = (event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>) =>
  event.key === 'Enter' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
export const NEW_LINE = '\x1b\r';
