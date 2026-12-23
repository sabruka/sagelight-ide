import type {
  OpenWindowHandle,
  SendOutcome,
  SessionProbe,
  TerminalAppLauncher,
  TerminalLaunch,
} from '../launch/terminal-apps';
import type { Workspace } from './workspace';

export type WorkspaceControl = Pick<
  Workspace,
  'openClaude' | 'has' | 'isRunning' | 'resume' | 'send' | 'snapshot' | 'closeSpace'
>;

/**
 * Sagelight's own Workspace as a worker app. A Space stays findable after its Claude ends, even across restarts:
 * Resume reopens the conversation there with `claude --resume`.
 */
export class NativeWorkspaceApp implements TerminalAppLauncher {
  constructor(
    private readonly workspace: WorkspaceControl,
    /** Switches the window to the Workspace tab on that Space. */
    private readonly reveal: (spaceId: string) => void,
  ) {}

  async open({ itemId, title, folder, argv }: TerminalLaunch): Promise<string> {
    const spaceId = this.workspace.openClaude({ itemId, title, folder, argv });
    this.reveal(spaceId);
    return spaceId;
  }

  async findSessions(probes: readonly SessionProbe[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const probe of probes) {
      const handle = probe.handles.findLast((candidate) => this.workspace.has(candidate));
      if (handle !== undefined) found.set(probe.key, handle);
    }
    return found;
  }

  isRunning(handle: string): boolean {
    return this.workspace.isRunning(handle);
  }

  async listWindows(): Promise<OpenWindowHandle[]> {
    return this.workspace.snapshot().spaces.map((space) => ({ handle: space.id, title: space.name }));
  }

  async close(handle: string): Promise<void> {
    if (this.workspace.has(handle)) this.workspace.closeSpace(handle);
  }

  async focus(handle: string): Promise<void> {
    this.workspace.resume(handle);
    this.reveal(handle);
  }

  async send(handle: string, prompt: string): Promise<SendOutcome> {
    if (!this.workspace.send(handle, prompt)) return 'busy';
    this.reveal(handle);
    return 'sent';
  }
}
