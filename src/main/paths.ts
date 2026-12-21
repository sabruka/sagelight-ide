import { app } from 'electron';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';

/** The default agent files shipped with the app: `resources/agents` in dev, `<resources>/agents` when packaged. */
export function bundledAgentsDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'agents') : join(app.getAppPath(), 'resources', 'agents');
}

/** The VPets shipped with the app: `resources/pets` in dev, `<resources>/pets` when packaged. */
export function bundledPetsDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'pets') : join(app.getAppPath(), 'resources', 'pets');
}

/** The app icon PNG: `resources/icon.png` in dev, `<resources>/icon.png` when packaged. */
export function appIconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'resources', 'icon.png');
}

/**
 * The Claude Code binary the Agent SDK ships for this platform. Pass it to `query()` as
 * `pathToClaudeCodeExecutable`: the SDK's own lookup returns a path inside app.asar, which cannot be spawned.
 */
export function claudeExecutablePath(): string {
  const require = createRequire(import.meta.url);
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const variants = process.platform === 'linux' ? ['', '-musl'] : [''];
  for (const variant of variants) {
    try {
      const path = require.resolve(
        `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${variant}/${exe}`,
      );
      return path.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`);
    } catch {
      // try the next variant
    }
  }
  throw new Error(`no bundled Claude Code binary for ${process.platform}-${process.arch}`);
}

/**
 * Claude Code's temp folder: /private/tmp/claude-<uid> on macOS, /tmp/claude-<uid> elsewhere. End-to-end runs point
 * SAGELIGHT_CLAUDE_TMP at a sandbox folder, so a test never lists or clears the owner's.
 */
export function claudeTempFolder(): string {
  if (process.env.SAGELIGHT_CLAUDE_TMP) return process.env.SAGELIGHT_CLAUDE_TMP;
  const uid = process.getuid?.() ?? 0;
  return process.platform === 'darwin' ? `/private/tmp/claude-${uid}` : `/tmp/claude-${uid}`;
}
