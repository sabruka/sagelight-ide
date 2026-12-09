import { SLACK_SHOWN, SOURCE_IDS, type IntakeSnapshot, type SourceId } from '@shared/domain';
import type { ViewId } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { HoverCard } from '../../ui/HoverCard';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { StatusDot } from '../../ui/StatusDot';
import { formatRelative } from '../../ui/time';
import { TONE_TEXT } from '../../ui/tone';
import { titleWithShortcut } from './keymap';
import { describeSource, RANKED_BY_LABEL, SOURCE_LABEL } from './presentation';

interface IntakeHeaderProps {
  snapshot: IntakeSnapshot;
  activeCount: number;
  now: Date;
  refreshError: string | null;
  onRefresh: () => void;
  onRefreshSource: (id: SourceId) => void;
  onDismissRefreshError: () => void;
  navigate: (view: ViewId) => void;
}

export function IntakeHeader(props: IntakeHeaderProps) {
  const { snapshot, activeCount, now, refreshError, onRefresh, onRefreshSource, onDismissRefreshError, navigate } =
    props;
  const ranked =
    snapshot.lastRefreshedAt === null
      ? 'Never refreshed'
      : `Ranked by ${snapshot.rankedBy ? RANKED_BY_LABEL[snapshot.rankedBy] : 'nobody yet'} · ${formatRelative(snapshot.lastRefreshedAt, now)}`;

  return (
    <>
      <PageHeader title="Intake" meta={activeCount}>
        <ul aria-label="Sources" className="flex items-center gap-1">
          {SOURCE_IDS.filter((id) => SLACK_SHOWN || id !== 'slack').map((id) => (
            <SourceChip
              key={id}
              id={id}
              snapshot={snapshot}
              now={now}
              onSetup={() => navigate('settings')}
              onRefresh={() => onRefreshSource(id)}
            />
          ))}
        </ul>
        <span className="truncate text-micro text-fg-faint">{ranked}</span>
        <Button
          variant="primary"
          icon="refresh"
          spinning={snapshot.refreshing}
          disabled={snapshot.refreshing}
          title={titleWithShortcut('refresh')}
          onClick={onRefresh}
        >
          {snapshot.refreshing ? 'Refreshing' : 'Refresh'}
        </Button>
      </PageHeader>
      {refreshError && (
        <div className="border-b border-line-soft px-4 py-2">
          <InlineError title="Refresh failed" message={refreshError} onDismiss={onDismissRefreshError} />
        </div>
      )}
      {snapshot.rankingNotice && (
        <div
          role="note"
          className="flex items-center gap-2 border-b border-warn/15 bg-warn/[0.06] px-4 py-1.5 text-meta text-warn"
        >
          <Icon name="alert" size={13} className="text-warn" />
          {snapshot.rankingNotice}
        </div>
      )}
    </>
  );
}

interface SourceChipProps {
  id: SourceId;
  snapshot: IntakeSnapshot;
  now: Date;
  onSetup: () => void;
  /** Refreshes this source on its own, without re-ranking. */
  onRefresh: () => void;
}

function SourceChip({ id, snapshot, now, onSetup, onRefresh }: SourceChipProps) {
  const chip = describeSource(snapshot.sources[id], now);
  const body = (
    <>
      <StatusDot tone={chip.tone} pulse={chip.pulse} />
      <span className="text-fg">{SOURCE_LABEL[id]}</span>
      <span className={TONE_TEXT[chip.tone]}>{chip.text}</span>
    </>
  );
  const shape = 'flex h-6 items-center gap-1.5 rounded px-2 text-micro ring-1 ring-line-soft ring-inset';
  const clickable = `${shape} hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent`;
  const status = snapshot.sources[id];
  // One refresh at a time, as with the Refresh button.
  const busy = snapshot.refreshing;
  const refreshLabel = `Refresh ${SOURCE_LABEL[id]} only`;
  if (status.state === 'error') {
    return (
      <li>
        <HoverCard
          content={
            <>
              <p className="font-medium">
                {SOURCE_LABEL[id]} failed {formatRelative(status.finishedAt, now)}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-fg-muted">{status.message}</p>
              <p className="mt-1 text-fg-faint">Click to refresh {SOURCE_LABEL[id]} only.</p>
            </>
          }
        >
          <button type="button" aria-label={refreshLabel} disabled={busy} onClick={onRefresh} className={clickable}>
            {body}
          </button>
        </HoverCard>
      </li>
    );
  }
  if (chip.needsSetup) {
    return (
      <li>
        <HoverCard content={`${chip.detail} Opens Settings.`}>
          <button type="button" onClick={onSetup} className={`${shape} hover:bg-hover`}>
            {body}
            <Icon name="chevron-right" size={11} className="text-fg-faint" />
          </button>
        </HoverCard>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        aria-label={refreshLabel}
        title={busy ? chip.detail : `${chip.detail}. Click to refresh ${SOURCE_LABEL[id]} only.`}
        disabled={busy}
        onClick={onRefresh}
        className={clickable}
      >
        {body}
      </button>
    </li>
  );
}
