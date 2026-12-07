import type { InboxSnapshot, SourceId } from '@shared/domain';
import type { ViewId } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { StatusDot } from '../../ui/StatusDot';
import { formatRelative } from '../../ui/time';
import { TONE_TEXT } from '../../ui/tone';
import { titleWithShortcut } from './keymap';
import { describeSource, RANKED_BY_LABEL, SOURCE_LABEL } from './presentation';

interface InboxHeaderProps {
  snapshot: InboxSnapshot;
  activeCount: number;
  now: Date;
  refreshError: string | null;
  onRefresh: () => void;
  onDismissRefreshError: () => void;
  navigate: (view: ViewId) => void;
}

export function InboxHeader(props: InboxHeaderProps) {
  const { snapshot, activeCount, now, refreshError, onRefresh, onDismissRefreshError, navigate } = props;
  const ranked =
    snapshot.lastRefreshedAt === null
      ? 'Never refreshed'
      : `Ranked by ${snapshot.rankedBy ? RANKED_BY_LABEL[snapshot.rankedBy] : 'nobody yet'} · ${formatRelative(snapshot.lastRefreshedAt, now)}`;

  return (
    <>
      <PageHeader title="Inbox" meta={activeCount}>
        <ul aria-label="Sources" className="flex items-center gap-1">
          {(Object.keys(snapshot.sources) as SourceId[]).map((id) => (
            <SourceChip key={id} id={id} snapshot={snapshot} now={now} onSetup={() => navigate('settings')} />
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
          className="flex items-center gap-2 border-b border-amber-400/15 bg-amber-400/[0.06] px-4 py-1.5 text-meta text-amber-200"
        >
          <Icon name="alert" size={13} className="text-amber-300" />
          {snapshot.rankingNotice}
        </div>
      )}
    </>
  );
}

interface SourceChipProps {
  id: SourceId;
  snapshot: InboxSnapshot;
  now: Date;
  onSetup: () => void;
}

function SourceChip({ id, snapshot, now, onSetup }: SourceChipProps) {
  const chip = describeSource(snapshot.sources[id], now);
  const body = (
    <>
      <StatusDot tone={chip.tone} pulse={chip.pulse} />
      <span className="text-fg">{SOURCE_LABEL[id]}</span>
      <span className={TONE_TEXT[chip.tone]}>{chip.text}</span>
    </>
  );
  const shape = 'flex h-6 items-center gap-1.5 rounded px-2 text-micro ring-1 ring-line-soft ring-inset';
  return (
    <li>
      {chip.needsSetup ? (
        <button
          type="button"
          title={`${chip.detail} Opens Settings.`}
          onClick={onSetup}
          className={`${shape} hover:bg-hover`}
        >
          {body}
          <Icon name="chevron-right" size={11} className="text-fg-faint" />
        </button>
      ) : (
        <span title={chip.detail} className={shape}>
          {body}
        </span>
      )}
    </li>
  );
}
