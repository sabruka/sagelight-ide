import { useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { sagelight } from '../../api';
import { isShiftEnter, NEW_LINE } from './keys';
import { openLink } from './links';

/** Every theme's code font is not monospaced; a terminal's must be. */
const FONT = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

const cssVar = (element: Element, name: string) => getComputedStyle(element).getPropertyValue(name).trim() || undefined;

/**
 * One Workspace terminal, drawn with xterm.js. The process runs in main: this redraws what it printed so far, then
 * follows it, and sends keystrokes and size changes back.
 */
export function TerminalPane({ terminalId, title, alive }: { terminalId: string; title: string; alive: boolean }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = host.current!;
    const background = cssVar(element, '--canvas');
    const terminal = new Terminal({
      fontFamily: FONT,
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      // Links the program marks as such (OSC 8). xterm's own handler asks with confirm() and then opens a blank window.
      linkHandler: { activate: (event, uri) => openLink(event, uri) },
      theme: {
        background,
        foreground: cssVar(element, '--fg'),
        cursor: cssVar(element, '--accent-500'),
        selectionBackground: cssVar(element, '--accent-600'),
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    // Plain URLs in the output.
    terminal.loadAddon(new WebLinksAddon((event, uri) => openLink(event, uri)));
    terminal.open(element);

    // Output that arrives before the redraw answers is already in it: main sends the answer after that output.
    let attached = false;
    let live = true;
    const offData = sagelight.workspace.onData((chunk) => {
      if (attached && chunk.terminalId === terminalId) terminal.write(chunk.data);
    });
    void sagelight.workspace.attach(terminalId).then((scrollback) => {
      if (!live) return;
      terminal.write(scrollback);
      attached = true;
    });
    const input = terminal.onData((data) => sagelight.workspace.write(terminalId, data));
    terminal.attachCustomKeyEventHandler((event) => {
      if (!isShiftEnter(event)) return true;
      if (event.type === 'keydown') sagelight.workspace.write(terminalId, NEW_LINE);
      event.preventDefault();
      return false;
    });

    const resize = () => {
      if (!element.isConnected || element.clientWidth === 0) return;
      fit.fit();
      sagelight.workspace.resize(terminalId, terminal.cols, terminal.rows);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    terminal.focus();

    return () => {
      live = false;
      observer.disconnect();
      offData();
      input.dispose();
      terminal.dispose();
    };
  }, [terminalId]);

  return (
    <section aria-label={`Terminal ${title}`} className="relative flex min-h-0 flex-1 flex-col bg-canvas">
      {/* The fit addon sizes the terminal to its parent's box, so the padding sits outside it. */}
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-x-2 inset-y-1.5 overflow-hidden" />
      </div>
      {!alive && (
        <p className="shrink-0 border-t border-line-soft bg-panel px-3 py-1 text-micro text-fg-faint">
          This process has ended.
        </p>
      )}
    </section>
  );
}
