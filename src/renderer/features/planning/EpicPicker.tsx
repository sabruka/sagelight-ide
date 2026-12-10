import { useState, type FormEvent } from 'react';
import type { EpicMatch } from '@shared/planning';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { InlineError } from '../../ui/InlineError';
import { errorMessage } from '../../ui/remote';
import { inputClass } from '../settings/fields';
import { Confirm } from './Confirm';

interface EpicPickerProps {
  /** Epics already found by the title. */
  matches: readonly EpicMatch[];
  /** The new epic to offer: its name and Jira project, both editable. */
  proposal: { summary: string; projectKey: string } | null;
  onPick: (epic: EpicMatch) => void;
}

/** Choosing the project's epic: one Jira found, one found by a search, or a new one created after a confirm. */
export function EpicPicker({ matches: found, proposal, onPick }: EpicPickerProps) {
  const [matches, setMatches] = useState<readonly EpicMatch[]>(found);
  const [query, setQuery] = useState(proposal?.summary ?? '');
  const [summary, setSummary] = useState(proposal?.summary ?? '');
  const [projectKey, setProjectKey] = useState(proposal?.projectKey ?? '');
  const [busy, setBusy] = useState<'search' | 'create' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('search');
    setError(null);
    try {
      setMatches(await sagelight.planning.searchEpics({ text: query }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    setBusy('create');
    setError(null);
    try {
      onPick(
        await sagelight.planning.createEpic({ summary: summary.trim(), projectKey: projectKey.trim().toUpperCase() }),
      );
      setConfirming(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-2">
      {matches.length > 0 ? (
        <ul aria-label="Epics found" className="grid grid-cols-1 gap-1">
          {matches.map((epic) => (
            <li key={epic.key} className="flex items-center gap-2">
              <Button onClick={() => onPick(epic)} aria-label={`Use ${epic.key}`}>
                Use
              </Button>
              <span className="font-mono text-meta text-fg-strong">{epic.key}</span>
              <span className="min-w-0 truncate text-meta text-fg">{epic.summary}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-micro text-fg-faint">No epic found yet.</p>
      )}
      <form onSubmit={(event) => void search(event)} className="flex items-center gap-2">
        <input
          aria-label="Search epics"
          placeholder="Search Jira epics"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={`${inputClass} flex-1`}
        />
        <Button type="submit" icon="refresh" spinning={busy === 'search'} disabled={busy !== null || !query.trim()}>
          Search
        </Button>
      </form>
      <div className="grid grid-cols-1 gap-1 rounded-md bg-canvas/60 p-2 ring-1 ring-line-soft">
        <span className="text-micro text-fg-faint">Or create one</span>
        <div className="flex items-center gap-2">
          <input
            aria-label="New epic name"
            placeholder="Epic name"
            value={summary}
            onChange={(event) => {
              setSummary(event.target.value);
              setConfirming(false);
            }}
            className={`${inputClass} flex-1`}
          />
          <input
            aria-label="New epic project"
            placeholder="KEY"
            value={projectKey}
            onChange={(event) => {
              setProjectKey(event.target.value);
              setConfirming(false);
            }}
            className={`${inputClass} w-20 font-mono uppercase`}
          />
          <Button
            icon="plus"
            disabled={busy !== null || !summary.trim() || !projectKey.trim()}
            onClick={() => setConfirming(true)}
          >
            Create epic
          </Button>
        </div>
        {confirming && (
          <Confirm
            label="Confirm create epic"
            question={`Create the epic “${summary.trim()}” in ${projectKey.trim().toUpperCase()}?`}
            confirmLabel="Create"
            variant="primary"
            busy={busy === 'create'}
            onConfirm={() => void create()}
            onCancel={() => setConfirming(false)}
          />
        )}
      </div>
      {error && <InlineError title="Jira" message={error} onDismiss={() => setError(null)} />}
    </div>
  );
}
