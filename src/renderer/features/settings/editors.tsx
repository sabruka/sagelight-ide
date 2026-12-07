import { useState, type FormEvent } from 'react';
import type { CustomCommand } from '@shared/domain';
import { Button } from '../../ui/Button';
import { StatusDot } from '../../ui/StatusDot';
import { inputClass } from './fields';

/** Resolves true when the change was saved, so a form clears only on success. */
type Save<T> = (value: T) => Promise<boolean>;

export function ApiKeyField({ hasApiKey, onSave }: { hasApiKey: boolean; onSave: Save<string | null> }) {
  const [key, setKey] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (key.trim() !== '' && (await onSave(key.trim()))) setKey('');
  };
  return (
    <div className="grid w-full gap-1.5">
      <span className="flex items-center gap-2 text-meta">
        <StatusDot tone={hasApiKey ? 'good' : 'neutral'} />
        {hasApiKey ? 'A key is stored in the OS keychain.' : "Not set. Sagelight uses Claude Code's own login."}
      </span>
      <form onSubmit={(event) => void submit(event)} className="flex items-center gap-2">
        <input
          type="password"
          autoComplete="off"
          aria-label="Anthropic API key"
          placeholder={hasApiKey ? 'Paste a new key to replace it' : 'sk-ant-…'}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className={`${inputClass} flex-1 font-mono`}
        />
        <Button type="submit" icon="key" disabled={key.trim() === ''}>
          Save key
        </Button>
        {hasApiKey && (
          <Button variant="danger" onClick={() => void onSave(null)}>
            Clear
          </Button>
        )}
      </form>
    </div>
  );
}

interface WorkspaceMapEditorProps {
  map: Readonly<Record<string, string>>;
  onSave: Save<Readonly<Record<string, string>>>;
  pickFolder: () => Promise<string | null>;
}

export function WorkspaceMapEditor({ map, onSave, pickFolder }: WorkspaceMapEditorProps) {
  const [key, setKey] = useState('');
  const [path, setPath] = useState('');
  const entries = Object.entries(map).sort(([a], [b]) => a.localeCompare(b));

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (await onSave({ ...map, [key.trim()]: path.trim() })) {
      setKey('');
      setPath('');
    }
  };
  const remove = (gone: string) => void onSave(Object.fromEntries(entries.filter(([name]) => name !== gone)));

  return (
    <div className="grid w-full gap-1">
      {entries.length === 0 && <span className="text-meta text-fg-faint">No mappings yet.</span>}
      {entries.length > 0 && (
        <ul aria-label="Workspace map" className="grid gap-px">
          {entries.map(([name, folder]) => (
            <li key={name} className="group flex h-6 items-center gap-2 text-micro">
              <code className="w-36 shrink-0 truncate font-mono text-accent-200">{name}</code>
              <span className="text-fg-faint">→</span>
              <code title={folder} className="min-w-0 flex-1 truncate font-mono text-fg">
                {folder}
              </code>
              <Button
                variant="ghost"
                icon="x"
                aria-label={`Remove ${name}`}
                title={`Remove ${name}`}
                onClick={() => remove(name)}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              />
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(event) => void add(event)} className="mt-1 flex items-center gap-1.5">
        <input
          aria-label="Repository or project key"
          placeholder="org/repo or PROJ"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className={`${inputClass} w-36 font-mono`}
        />
        <input
          aria-label="Folder"
          placeholder="/path/to/clone"
          value={path}
          onChange={(event) => setPath(event.target.value)}
          className={`${inputClass} flex-1 font-mono`}
        />
        <Button
          icon="folder"
          aria-label="Choose folder"
          title="Choose folder"
          onClick={() => void pickFolder().then((picked) => picked && setPath(picked))}
        />
        <Button type="submit" icon="plus" disabled={key.trim() === '' || path.trim() === ''}>
          Add
        </Button>
      </form>
    </div>
  );
}

interface CustomCommandsEditorProps {
  commands: readonly CustomCommand[];
  onSave: Save<readonly CustomCommand[]>;
}

export function CustomCommandsEditor({ commands, onSave }: CustomCommandsEditorProps) {
  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const next = { label: label.trim(), command: command.trim(), args: args.split(/\s+/).filter(Boolean) };
    if (await onSave([...commands, next])) {
      setLabel('');
      setCommand('');
      setArgs('');
    }
  };

  return (
    <div className="grid w-full gap-1">
      {commands.length === 0 && <span className="text-meta text-fg-faint">No custom commands yet.</span>}
      {commands.length > 0 && (
        <ul aria-label="Custom commands" className="grid gap-px">
          {commands.map((entry, index) => (
            <li key={`${entry.label}-${index}`} className="group flex h-6 items-center gap-2 text-micro">
              <span className="w-36 shrink-0 truncate text-fg-strong">{entry.label}</span>
              <code className="min-w-0 flex-1 truncate font-mono text-fg">
                {[entry.command, ...entry.args].join(' ')}
              </code>
              <Button
                variant="ghost"
                icon="x"
                aria-label={`Remove ${entry.label}`}
                title={`Remove ${entry.label}`}
                onClick={() => void onSave(commands.filter((_, at) => at !== index))}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              />
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(event) => void add(event)} className="mt-1 flex items-center gap-1.5">
        <input
          aria-label="Command label"
          placeholder="Label"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          className={`${inputClass} w-36`}
        />
        <input
          aria-label="Command"
          placeholder="command"
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          className={`${inputClass} w-32 font-mono`}
        />
        <input
          aria-label="Arguments"
          placeholder="args, split on spaces"
          value={args}
          onChange={(event) => setArgs(event.target.value)}
          className={`${inputClass} flex-1 font-mono`}
        />
        <Button type="submit" icon="plus" disabled={label.trim() === '' || command.trim() === ''}>
          Add
        </Button>
      </form>
    </div>
  );
}
