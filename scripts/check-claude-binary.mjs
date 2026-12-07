// electron-builder beforePack hook. npm installs only the host's Claude Code binary for the Agent SDK,
// so packaging another arch (x64 on an arm64 Mac) would ship an app whose Claude features cannot start.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import builder from 'electron-builder';

export default async function checkClaudeBinary(context) {
  const platform = context.electronPlatformName;
  const arch = builder.Arch[context.arch];
  const base = `claude-agent-sdk-${platform}-${arch}`;
  const candidates = platform === 'linux' ? [base, `${base}-musl`] : [base];
  const scope = join(import.meta.dirname, '..', 'node_modules', '@anthropic-ai');
  if (!candidates.some((name) => existsSync(join(scope, name)))) {
    throw new Error(`@anthropic-ai/${base} is not installed. Package ${platform}-${arch} on a matching host.`);
  }
}
