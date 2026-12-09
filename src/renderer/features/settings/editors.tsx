import { useState, type FormEvent } from 'react';
import type { Priorities } from '@shared/domain';
import { Button } from '../../ui/Button';
import { StatusDot } from '../../ui/StatusDot';
import { inputClass, TextField } from './fields';
import { added, ALGORITHM_LABEL, edited, moved, priorityRows, removed } from './priorities';

/** Resolves true when the change was saved, so a form clears only on success. */
type Save<T> = (value: T) => Promise<boolean>;

interface SecretFieldProps {
  isSet: boolean;
  onSave: Save<string | null>;
  label: string;
  placeholder: string;
  setStatus: string;
  unsetStatus: string;
  saveLabel: string;
}

/** A write-only secret: pasted, stored in the keychain, never shown again. */
function SecretField({ isSet, onSave, label, placeholder, setStatus, unsetStatus, saveLabel }: SecretFieldProps) {
  const [secret, setSecret] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (secret.trim() !== '' && (await onSave(secret.trim()))) setSecret('');
  };
  return (
    <div className="grid w-full gap-1.5">
      <span className="flex items-center gap-2 text-meta">
        <StatusDot tone={isSet ? 'good' : 'neutral'} />
        {isSet ? setStatus : unsetStatus}
      </span>
      <form onSubmit={(event) => void submit(event)} className="flex items-center gap-2">
        <input
          type="password"
          autoComplete="off"
          aria-label={label}
          placeholder={isSet ? 'Paste a new one to replace it' : placeholder}
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          className={`${inputClass} flex-1 font-mono`}
        />
        <Button type="submit" icon="key" disabled={secret.trim() === ''}>
          {saveLabel}
        </Button>
        {isSet && (
          <Button variant="danger" onClick={() => void onSave(null)}>
            Clear
          </Button>
        )}
      </form>
    </div>
  );
}

export function ApiKeyField({ hasApiKey, onSave }: { hasApiKey: boolean; onSave: Save<string | null> }) {
  return (
    <SecretField
      isSet={hasApiKey}
      onSave={onSave}
      label="Anthropic API key"
      placeholder="sk-ant-…"
      setStatus="A key is stored in the OS keychain."
      unsetStatus="Not set. Sagelight uses Claude Code's own login."
      saveLabel="Save key"
    />
  );
}

export function JiraTokenField({ hasToken, onSave }: { hasToken: boolean; onSave: Save<string | null> }) {
  return (
    <SecretField
      isSet={hasToken}
      onSave={onSave}
      label="Jira API token"
      placeholder="Atlassian API token"
      setStatus="A token is stored in the OS keychain."
      unsetStatus="Not set. Sagelight reads Jira through Claude."
      saveLabel="Save token"
    />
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

/** The owner's priority list: entries to add with +, reorder, edit and remove, around the algorithm's fixed row. */
export function PriorityListEditor({ priorities, onSave }: { priorities: Priorities; onSave: Save<Priorities> }) {
  const [text, setText] = useState('');
  const rows = priorityRows(priorities);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== '' && (await onSave(added(priorities, text.trim())))) setText('');
  };
  return (
    <div className="grid w-full gap-1">
      <ol aria-label="Priority list" className="grid gap-px">
        {rows.map((row, index) => {
          const name = row.kind === 'algorithm' ? ALGORITHM_LABEL : row.text;
          return (
            <li key={`${index}:${name}`} aria-label={name} className="group flex h-7 items-center gap-1.5 text-meta">
              <span className="w-4 shrink-0 text-right font-mono text-micro text-fg-faint">{index + 1}</span>
              {row.kind === 'algorithm' ? (
                <span
                  title="Everything that fits none of your priorities, ranked as usual"
                  className="flex h-6 min-w-0 flex-1 items-center rounded bg-accent-500/10 px-2 text-accent-200 ring-1 ring-accent-500/30"
                >
                  {ALGORITHM_LABEL}
                </span>
              ) : (
                <TextField
                  key={row.text}
                  label={`Priority ${index + 1}`}
                  value={row.text}
                  onCommit={(next) =>
                    void (next === '' ? onSave(removed(priorities, index)) : onSave(edited(priorities, index, next)))
                  }
                  className="flex-1"
                />
              )}
              <Button
                variant="ghost"
                icon="arrow-up"
                aria-label={`Move ${name} up`}
                title="Move up"
                disabled={index === 0}
                onClick={() => void onSave(moved(priorities, index, -1))}
              />
              <Button
                variant="ghost"
                icon="arrow-down"
                aria-label={`Move ${name} down`}
                title="Move down"
                disabled={index === rows.length - 1}
                onClick={() => void onSave(moved(priorities, index, 1))}
              />
              {row.kind === 'entry' ? (
                <Button
                  variant="ghost"
                  icon="x"
                  aria-label={`Remove ${name}`}
                  title="Remove"
                  onClick={() => void onSave(removed(priorities, index))}
                />
              ) : (
                <span className="w-6 shrink-0" />
              )}
            </li>
          );
        })}
      </ol>
      <form onSubmit={(event) => void add(event)} className="mt-1 flex items-center gap-1.5 pl-5.5">
        <input
          aria-label="New priority"
          placeholder="Sentry alerts, the GG-1900 epic, PRs from jo-lee…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className={`${inputClass} flex-1`}
        />
        <Button
          type="submit"
          icon="plus"
          aria-label="Add priority"
          title="Add priority"
          disabled={text.trim() === ''}
        />
      </form>
    </div>
  );
}
