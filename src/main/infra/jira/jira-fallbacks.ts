/** Remembers why the Jira API could not serve a read or a write, so the chip can say Claude stood in. */
export class JiraFallbacks {
  private logged = false;
  private reason: string | null = null;

  constructor(private readonly log: (line: string) => void = (line) => console.warn(line)) {}

  /** Logs `[jira] API unavailable, used Claude: <reason>` the first time per session; remembers the latest reason. */
  record(reason: string): void {
    this.reason = reason;
    if (this.logged) return;
    this.logged = true;
    this.log(`[jira] API unavailable, used Claude: ${reason}`);
  }

  /** The API answered: forget the latest reason. */
  succeeded(): void {
    this.reason = null;
  }

  notice(): string | null {
    return this.reason === null ? null : `Jira API unavailable: used Claude (${this.reason})`;
  }
}
