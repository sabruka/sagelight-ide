import { useState, type KeyboardEvent } from 'react';
import { isAgentFileName, parseAgentFile } from '@shared/agent-file';
import type { AgentFile } from '@shared/domain';
import { sagelight } from '../../api';
import { errorText } from './useAgents';

interface AgentEditorProps {
  /** The saved file, or null for a new agent that is not on disk yet. */
  file: AgentFile | null;
  text: string;
  takenFileNames: ReadonlySet<string>;
  onChange: (text: string) => void;
  onSaved: (fileName: string) => void;
  onDeleted: () => void;
}

export function AgentEditor({ file, text, takenFileNames, onChange, onSaved, onDeleted }: AgentEditorProps) {
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const parsed = parseAgentFile(file?.fileName ?? 'new.md', text);
  const target = file?.fileName ?? (parsed.valid ? `${parsed.definition.name}.md` : null);
  const problem = problemOf(file, parsed, takenFileNames);
  const canSave = problem === null && target !== null && (file === null || text !== file.content) && !busy;

  const run = async (failure: string, action: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(`${failure}: ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (!canSave || target === null) return;
    void run('Could not save', async () => {
      await sagelight.agents.save({ fileName: target, content: text });
      onSaved(target);
    });
  };

  const remove = (fileName: string) =>
    void run('Could not delete', async () => {
      await sagelight.agents.remove(fileName);
      onDeleted();
    });

  const openInTerminal = (agent: string) =>
    void run('Could not open a terminal', async () => {
      await sagelight.terminals.spawn({ profile: { kind: 'claude', agent }, cols: 120, rows: 30 });
    });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault();
      save();
    }
  };

  return (
    <section aria-label="Agent editor" className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-neutral-800 px-4 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-neutral-100">{file?.fileName ?? 'New agent'}</div>
          <div className="truncate text-xs text-neutral-500">{file?.path ?? 'Not saved yet'}</div>
        </div>
        {file?.valid && (
          <Button onClick={() => openInTerminal(file.definition.name)} disabled={busy}>
            Open in terminal
          </Button>
        )}
        {file !== null &&
          (confirmingDelete ? (
            <span className="flex items-center gap-1 text-xs text-neutral-300">
              Delete {file.fileName}?
              <Button tone="danger" onClick={() => remove(file.fileName)} disabled={busy}>
                Confirm delete
              </Button>
              <Button onClick={() => setConfirmingDelete(false)}>Cancel</Button>
            </span>
          ) : (
            <Button onClick={() => setConfirmingDelete(true)} disabled={busy}>
              Delete
            </Button>
          ))}
        <Button tone="primary" onClick={save} disabled={!canSave}>
          Save
        </Button>
      </header>
      {actionError && (
        <p role="alert" className="border-b border-red-900/60 bg-red-950/40 px-4 py-1.5 text-xs text-red-300">
          {actionError}
        </p>
      )}
      <textarea
        aria-label="Agent file"
        aria-describedby="agent-validation"
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        spellCheck={false}
        className="min-h-0 flex-1 resize-none bg-neutral-950 p-4 font-mono text-xs leading-relaxed text-neutral-200 outline-none"
      />
      <p
        id="agent-validation"
        aria-live="polite"
        className={`border-t border-neutral-800 px-4 py-1.5 text-xs ${problem ? 'text-red-400' : 'text-emerald-400'}`}
      >
        {problem ?? `Valid. Saves to ${target}.`}
      </p>
    </section>
  );
}

function problemOf(file: AgentFile | null, parsed: AgentFile, taken: ReadonlySet<string>): string | null {
  if (!parsed.valid) return parsed.error;
  if (file !== null) return null;
  const target = `${parsed.definition.name}.md`;
  if (!isAgentFileName(target)) return 'name must use lowercase letters, digits and hyphens: it becomes the file name';
  if (taken.has(target)) return `${target} already exists: choose another name`;
  return null;
}

interface ButtonProps {
  children: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'default' | 'primary' | 'danger';
}

const TONES = {
  default: 'bg-neutral-800 text-neutral-200 hover:bg-neutral-700',
  primary: 'bg-sky-700 text-white hover:bg-sky-600',
  danger: 'bg-red-800 text-white hover:bg-red-700',
};

export function Button({ children, onClick, disabled = false, tone = 'default' }: ButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`shrink-0 rounded px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${TONES[tone]}`}
    >
      {children}
    </button>
  );
}
