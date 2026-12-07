// Turns a terminal profile into the exact process to run. Pure: every input arrives as an argument.

import { basename, join } from 'node:path';
import type { AgentDefinition, TerminalId, TerminalProfile } from '@shared/domain';
import type { AgentCatalog } from '../../domain/ports';
import type { Launch } from '../pty/node-pty-host';
import { HOOK_ENV } from './hooks';

export interface LaunchContext {
  platform: NodeJS.Platform;
  /** Environment every pty starts from. */
  env: Readonly<Record<string, string>>;
  claudeBinary: string;
  /** The `--settings` file that registers Sagelight's hooks. */
  hookSettingsFile: string;
  /** Where the hook script appends each session's events. */
  eventsDir: string;
  /** An agent from the catalog, by name. Throws when it is missing or invalid. */
  agent: (name: string) => AgentDefinition;
}

export interface LaunchRequest {
  id: TerminalId;
  profile: TerminalProfile;
  cwd: string;
  cols: number;
  rows: number;
  /** Extra Claude CLI flags, in `--flag=value` form (hand-off permissions). */
  claudeArgs: readonly string[];
}

function shell(platform: NodeJS.Platform, env: Readonly<Record<string, string>>): { file: string; args: string[] } {
  if (platform === 'win32') return { file: 'powershell.exe', args: [] };
  // A login shell on macOS, so an app started from Finder still gets the owner's PATH.
  return { file: env.SHELL || '/bin/sh', args: platform === 'darwin' ? ['-l'] : [] };
}

/** `--agents` takes inline JSON in interactive mode; a file path works only with `--print`. */
function agentArgs(agent: AgentDefinition): string[] {
  const definition = {
    description: agent.description,
    prompt: agent.prompt,
    ...(agent.tools.length > 0 ? { tools: agent.tools } : {}),
    ...(agent.model !== null ? { model: agent.model } : {}),
  };
  return ['--agents', JSON.stringify({ [agent.name]: definition }), '--agent', agent.name];
}

export function planLaunch(request: LaunchRequest, context: LaunchContext): Launch {
  const { id, profile, cwd, cols, rows } = request;
  const base = { cwd, cols, rows };
  switch (profile.kind) {
    case 'shell':
      return { ...base, ...shell(context.platform, context.env), env: context.env };
    case 'custom':
      return { ...base, file: profile.command, args: profile.args, env: context.env };
    case 'claude':
      return {
        ...base,
        file: context.claudeBinary,
        args: [
          '--settings',
          context.hookSettingsFile,
          ...(profile.resumeSessionId ? ['--resume', profile.resumeSessionId] : []),
          ...(profile.agent ? agentArgs(context.agent(profile.agent)) : []),
          ...request.claudeArgs,
          // After `--`, so a variadic flag never swallows the prompt.
          ...(profile.prompt ? ['--', profile.prompt] : []),
        ],
        env: { ...context.env, [HOOK_ENV.terminalId]: id, [HOOK_ENV.eventsDir]: context.eventsDir },
      };
  }
}

export function titleFor(profile: TerminalProfile, context: Pick<LaunchContext, 'platform' | 'env'>): string {
  switch (profile.kind) {
    case 'shell':
      return basename(shell(context.platform, context.env).file).replace(/\.exe$/, '');
    case 'custom':
      return profile.label;
    case 'claude':
      return profile.agent ? `claude: ${profile.agent}` : 'claude';
  }
}

/** Looks up an agent profile's definition in the agent catalog. */
export function agentFrom(catalog: Pick<AgentCatalog, 'list'>): (name: string) => AgentDefinition {
  return (name) => {
    const file = catalog.list().find((candidate) => candidate.valid && candidate.definition.name === name);
    if (!file?.valid) throw new Error(`agent "${name}" is missing or invalid`);
    return file.definition;
  };
}

/** First executable named `name` on PATH. */
export function findOnPath(
  name: string,
  path: string | undefined,
  platform: NodeJS.Platform,
  isExecutable: (file: string) => boolean,
): string | null {
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of (path ?? '').split(platform === 'win32' ? ';' : ':')) {
    for (const candidate of names) {
      if (dir && isExecutable(join(dir, candidate))) return join(dir, candidate);
    }
  }
  return null;
}
