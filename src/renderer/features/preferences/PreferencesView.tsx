import { useState } from 'react';
import type { FeedbackId, PriorityFeedback } from '@shared/domain';
import { sagelight } from '../../api';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage, useRemote } from '../../ui/remote';
import { Switch } from '../../ui/Switch';
import { formatRelative } from '../../ui/time';
import { useNow } from '../../ui/useNow';
import { DIRECTION_PRESENTATION, KIND_PRESENTATION } from '../inbox/presentation';

const loadFeedback = () => sagelight.feedback.list();

export function PreferencesView() {
  const { state, reload, retry } = useRemote(loadFeedback);
  const now = useNow();
  const [confirming, setConfirming] = useState<FeedbackId | null>(null);
  const [failure, setFailure] = useState<{ id: FeedbackId; message: string } | null>(null);

  const act = async (id: FeedbackId, change: () => Promise<void>) => {
    setFailure(null);
    try {
      await change();
    } catch (error) {
      setFailure({ id, message: errorMessage(error) });
    }
    reload();
  };

  const feedback = state.status === 'ready' ? state.value : [];
  const activeCount = feedback.filter((entry) => entry.active).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Preferences"
        meta={state.status === 'ready' ? `${activeCount} active · ${feedback.length - activeCount} off` : undefined}
      />
      <p className="flex items-center gap-2 border-b border-line-soft px-4 py-2 text-meta text-fg-muted">
        <Icon name="sliders" size={13} className="text-accent-400" />
        The prioritizer reads every active entry on each refresh. Turn one off to stop it steering the ranking without
        losing it.
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        {state.status === 'loading' && <p className="p-4 text-meta text-fg-faint">Loading feedback…</p>}
        {state.status === 'error' && (
          <div className="p-4">
            <InlineError title="Couldn't load your feedback" message={state.message} onRetry={retry} />
          </div>
        )}
        {state.status === 'ready' && feedback.length === 0 && (
          <p className="px-6 py-16 text-center text-meta text-fg-faint">
            No feedback yet. Bump an inbox item up or down with a reason and it shows up here.
          </p>
        )}
        {feedback.length > 0 && (
          <ul aria-label="Feedback">
            {feedback.map((entry) => (
              <FeedbackRow
                key={entry.id}
                entry={entry}
                now={now}
                confirming={confirming === entry.id}
                failure={failure?.id === entry.id ? failure.message : null}
                onToggle={(active) => void act(entry.id, () => sagelight.feedback.setActive(entry.id, active))}
                onDelete={() => {
                  if (confirming !== entry.id) return setConfirming(entry.id);
                  setConfirming(null);
                  void act(entry.id, () => sagelight.feedback.remove(entry.id));
                }}
                onCancelDelete={() => setConfirming(null)}
                onDismissFailure={() => setFailure(null)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

interface FeedbackRowProps {
  entry: PriorityFeedback;
  now: Date;
  confirming: boolean;
  failure: string | null;
  onToggle: (active: boolean) => void;
  onDelete: () => void;
  onCancelDelete: () => void;
  onDismissFailure: () => void;
}

function FeedbackRow(props: FeedbackRowProps) {
  const { entry, now, confirming, failure, onToggle, onDelete, onCancelDelete, onDismissFailure } = props;
  const direction = DIRECTION_PRESENTATION[entry.direction];
  const kind = KIND_PRESENTATION[entry.itemSnapshot.kind];
  return (
    <li aria-label={entry.reason} className="group border-b border-line-soft px-4 hover:bg-panel">
      <div className="flex h-12 items-center gap-3">
        <Switch
          checked={entry.active}
          label={entry.active ? 'Active: the prioritizer reads it' : 'Off: the prioritizer ignores it'}
          onChange={onToggle}
        />
        <Icon name={direction.icon} size={14} className={entry.active ? direction.className : 'text-fg-faint'} />
        <div className={`flex min-w-0 flex-1 flex-col ${entry.active ? '' : 'opacity-50'}`}>
          <span className="selectable truncate text-fg-strong">{entry.reason}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-micro text-fg-faint">
            <Badge className={kind.accent}>{kind.label}</Badge>
            <span className="truncate">{entry.itemSnapshot.title}</span>
          </span>
        </div>
        <span className="shrink-0 text-micro text-fg-faint">{formatRelative(entry.createdAt, now)}</span>
        {confirming ? (
          <Button variant="danger" icon="trash" autoFocus onClick={onDelete} onBlur={onCancelDelete}>
            Delete for good?
          </Button>
        ) : (
          <Button
            variant="ghost"
            icon="trash"
            aria-label="Delete"
            title="Delete"
            onClick={onDelete}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          />
        )}
      </div>
      {failure && (
        <div className="pb-2">
          <InlineError title="That didn't work" message={failure} onDismiss={onDismissFailure} />
        </div>
      )}
    </li>
  );
}
