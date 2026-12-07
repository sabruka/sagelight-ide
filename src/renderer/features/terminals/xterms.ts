// One xterm per live session, created when the session appears and kept until it closes, so switching
// tabs never loses scrollback. Output goes straight from the IPC event into the xterm, never through React state.

import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { TerminalId } from '@shared/domain';
import { sagelight } from '../../api';
import { currentTheme } from '../../theme/current-theme';
import { THEMES } from '../../theme/themes';

interface Xterm {
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  opened: boolean;
}

const xterms = new Map<TerminalId, Xterm>();

/** The size the last visible terminal fitted to; new sessions start at it. */
export const lastSize = { cols: 100, rows: 30 };

function ensure(id: TerminalId): Xterm {
  const existing = xterms.get(id);
  if (existing) return existing;
  const term = new Terminal({
    fontFamily: 'Menlo, Consolas, "DejaVu Sans Mono", monospace',
    fontSize: 12,
    cursorBlink: true,
    theme: THEMES[currentTheme.get()].xterm,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // window.open reaches main's window-open handler, which sends http(s) links to the desktop module.
  term.loadAddon(new WebLinksAddon((_event, uri) => window.open(uri)));
  term.onData((data) => sagelight.terminals.write(id, data));
  term.onResize(({ cols, rows }) => sagelight.terminals.resize(id, cols, rows));
  const host = document.createElement('div');
  host.className = 'h-full w-full';
  const xterm = { term, fit, host, opened: false };
  xterms.set(id, xterm);
  return xterm;
}

// Every open terminal follows a theme change live.
currentTheme.subscribe(() => {
  const theme = THEMES[currentTheme.get()].xterm;
  for (const { term } of xterms.values()) term.options.theme = theme;
});

export function writeTo(id: TerminalId, data: string): void {
  ensure(id).term.write(data);
}

/** Puts the session's xterm into `container`, opening it the first time. */
export function attach(id: TerminalId, container: HTMLElement): void {
  const xterm = ensure(id);
  if (xterm.host.parentElement !== container) container.appendChild(xterm.host);
  if (!xterm.opened) {
    xterm.term.open(xterm.host);
    xterm.opened = true;
  }
}

/** Fits a visible terminal to its container and gives it keyboard focus within the window. */
export function fitAndFocus(id: TerminalId): void {
  const xterm = xterms.get(id);
  if (!xterm?.opened) return;
  xterm.fit.fit();
  lastSize.cols = xterm.term.cols;
  lastSize.rows = xterm.term.rows;
  xterm.term.focus();
}

export function dispose(id: TerminalId): void {
  xterms.get(id)?.term.dispose();
  xterms.delete(id);
}
