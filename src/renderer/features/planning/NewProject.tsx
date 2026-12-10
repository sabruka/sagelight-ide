import { useState, type FormEvent } from 'react';
import {
  LINK_KIND_LABEL,
  type EpicMatch,
  type PlanDiscovery,
  type PlanLinks,
  type PlanProjectView,
  type PlanSuggestion,
} from '@shared/planning';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { InlineError } from '../../ui/InlineError';
import { errorMessage } from '../../ui/remote';
import { inputClass } from '../settings/fields';
import { EpicPicker } from './EpicPicker';

const FROM: Record<PlanSuggestion['from'], string> = { prd: 'the PRD', rfc: 'the RFC', epic: 'the epic' };

/** The start links plus each suggestion the owner ticked. */
function withAccepted(links: PlanLinks, accepted: readonly PlanSuggestion[]): PlanLinks {
  const next = { ...links, design: [...links.design] };
  for (const { kind, url } of accepted) {
    if (kind === 'design') next.design.push(url);
    else if (next[kind] === null) next[kind] = url;
  }
  return next;
}

interface NewProjectProps {
  onCreated: (view: PlanProjectView) => void;
  onCancel?: () => void;
}

/**
 * Starting a project from one link: the epic it is or its PRD links, else one found or created; the RFC and design links
 * the documents point at are offered, one tick each.
 */
export function NewProject({ onCreated, onCancel }: NewProjectProps) {
  const [link, setLink] = useState('');
  const [title, setTitle] = useState('');
  const [found, setFound] = useState<PlanDiscovery | null>(null);
  const [epic, setEpic] = useState<EpicMatch | null>(null);
  const [changingEpic, setChangingEpic] = useState(false);
  const [accepted, setAccepted] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<'discover' | 'create' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const discover = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('discover');
    setError(null);
    try {
      const discovery = await sagelight.planning.discover({ link: link.trim(), title: title.trim() });
      setFound(discovery);
      setTitle(discovery.title);
      setEpic(discovery.epic);
      setChangingEpic(false);
      setAccepted([]);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const create = async () => {
    if (!found) return;
    setBusy('create');
    setError(null);
    try {
      const ticked = found.suggestions.filter((suggestion) => accepted.includes(suggestion.url));
      onCreated(
        await sagelight.planning.create({
          title: title.trim(),
          epicKey: epic?.key ?? null,
          links: withAccepted(found.links, ticked),
        }),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="New project" className="mx-auto grid w-full max-w-2xl gap-4 px-6 py-6">
      <h2 className="font-display text-ui font-semibold text-fg-strong">New project</h2>
      <form onSubmit={(event) => void discover(event)} className="grid gap-2">
        <label className="grid gap-1 text-micro text-fg-faint">
          Start from a Jira epic, a PRD, an RFC or a design link
          <input
            aria-label="Start link"
            placeholder="GG-1305, or https://…"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            className={`${inputClass} font-mono`}
          />
        </label>
        <label className="grid gap-1 text-micro text-fg-faint">
          Title
          <input
            aria-label="Project title"
            placeholder="Found from the link when you leave it empty"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={inputClass}
          />
        </label>
        <div className="flex gap-2">
          <Button
            type="submit"
            variant={found ? 'default' : 'primary'}
            icon="refresh"
            spinning={busy === 'discover'}
            disabled={busy !== null || !link.trim()}
          >
            {busy === 'discover' ? 'Looking…' : 'Look up'}
          </Button>
          {onCancel && (
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </form>

      {found && (
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <h3 className="text-micro font-semibold tracking-wider text-fg-faint uppercase">Epic</h3>
            {epic && !changingEpic ? (
              <div className="flex items-center gap-2">
                <span className="font-mono text-meta text-fg-strong" data-testid="chosen-epic">
                  {epic.key}
                </span>
                <span className="min-w-0 truncate text-meta text-fg">{epic.summary}</span>
                {found.epic?.key === epic.key && found.epicFrom === 'prd' && (
                  <span className="text-micro text-fg-faint">linked from the PRD</span>
                )}
                <Button variant="ghost" onClick={() => setChangingEpic(true)}>
                  Change
                </Button>
              </div>
            ) : (
              <EpicPicker
                matches={found.matches}
                proposal={found.proposal ?? { summary: title, projectKey: '' }}
                onPick={(picked) => {
                  setEpic(picked);
                  setChangingEpic(false);
                }}
              />
            )}
          </div>

          {found.suggestions.length > 0 && (
            <div className="grid gap-1.5">
              <h3 className="text-micro font-semibold tracking-wider text-fg-faint uppercase">Links found</h3>
              {found.suggestions.map((suggestion) => (
                <label key={suggestion.url} className="flex items-center gap-2 text-meta text-fg">
                  <input
                    type="checkbox"
                    checked={accepted.includes(suggestion.url)}
                    onChange={(event) =>
                      setAccepted((was) =>
                        event.target.checked ? [...was, suggestion.url] : was.filter((url) => url !== suggestion.url),
                      )
                    }
                  />
                  <span className="shrink-0 text-fg-strong">{LINK_KIND_LABEL[suggestion.kind]}</span>
                  <span className="min-w-0 truncate font-mono text-micro">{suggestion.url}</span>
                  <span className="shrink-0 text-micro text-fg-faint">from {FROM[suggestion.from]}</span>
                </label>
              ))}
            </div>
          )}

          {found.notes.length > 0 && (
            <ul className="grid gap-0.5 text-micro text-fg-faint">
              {found.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}

          <div>
            <Button
              variant="primary"
              icon="check"
              spinning={busy === 'create'}
              disabled={busy !== null || !title.trim()}
              onClick={() => void create()}
            >
              Create project
            </Button>
          </div>
        </div>
      )}
      {error && <InlineError title="Couldn't start the project" message={error} onDismiss={() => setError(null)} />}
    </section>
  );
}
