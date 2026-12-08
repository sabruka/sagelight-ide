import { Button } from './Button';
import { Icon } from './Icon';

interface InlineErrorProps {
  title: string;
  message: string;
  onRetry?: () => void;
  /** The retry button's label; "Retry" by default. */
  retryLabel?: string;
  onDismiss?: () => void;
}

/** A failed call, shown where it happened. Never blocks the rest of the view. */
export function InlineError({ title, message, onRetry, retryLabel = 'Retry', onDismiss }: InlineErrorProps) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md bg-bad/[0.07] px-3 py-2 text-meta ring-1 ring-bad/20 ring-inset"
    >
      <Icon name="alert" size={14} className="mt-0.5 text-bad" />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-bad">{title}</div>
        <div className="selectable font-mono text-micro break-words text-bad/80">{message}</div>
      </div>
      {onRetry && (
        <Button icon="refresh" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
      {onDismiss && <Button variant="ghost" icon="x" aria-label="Dismiss" title="Dismiss" onClick={onDismiss} />}
    </div>
  );
}
