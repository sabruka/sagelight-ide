import { app, type BrowserWindow } from 'electron';
import { once } from 'node:events';
import type { TerminalEvent, TerminalSession, TerminalWindowState } from '@shared/domain';

export interface TerminalWindowDeps {
  /** A new, hidden terminal window. */
  create: () => BrowserWindow;
  /** desktop.showWindow in production. */
  show: (win: BrowserWindow) => void;
  sessions: { list(): readonly TerminalSession[]; onEvent(listener: (event: TerminalEvent) => void): () => void };
  publish: (state: TerminalWindowState) => void;
}

/**
 * The window that holds the terminal tabs. Created on first use. Closing it only hides it, so its sessions keep
 * running until their tab closes or the app quits. Publishes its state whenever it shows, hides, or a session comes
 * or goes, so the main window can offer to show it again.
 */
export class TerminalWindow {
  private win: BrowserWindow | null = null;
  private loaded: Promise<unknown> = Promise.resolve();
  private visible = false;
  private quitting = false;

  constructor(private readonly deps: TerminalWindowDeps) {
    app.on('before-quit', () => {
      this.quitting = true;
    });
    deps.sessions.onEvent((event) => {
      if (event.type === 'created' || event.type === 'closed') this.publish();
    });
  }

  /**
   * Creates the window if it does not exist and waits for its page to load. The page subscribes to terminal events
   * before it finishes loading, so a session started after this loses none of its output.
   */
  async ready(): Promise<BrowserWindow> {
    const win = this.win && !this.win.isDestroyed() ? this.win : this.create();
    await this.loaded;
    return win;
  }

  async reveal(): Promise<void> {
    this.deps.show(await this.ready());
    this.setVisible(true);
  }

  state(): TerminalWindowState {
    return { visible: this.visible, sessions: this.deps.sessions.list().length };
  }

  private create(): BrowserWindow {
    const win = this.deps.create();
    this.loaded = Promise.race([once(win.webContents, 'did-finish-load'), once(win.webContents, 'did-fail-load')]);
    win.on('close', (event) => {
      if (this.quitting) return;
      event.preventDefault();
      win.hide();
      this.setVisible(false);
    });
    this.win = win;
    return win;
  }

  private setVisible(visible: boolean): void {
    this.visible = visible;
    this.publish();
  }

  private publish(): void {
    this.deps.publish(this.state());
  }
}
