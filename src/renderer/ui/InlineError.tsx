import { Button } from './Button';
import { Icon } from './Icon';

interface InlineErrorProps {
  title: string;
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}

/** A failed call, shown where it happened. Never blocks the rest of the view. */
export function InlineError({ title, message, onRetry, onDismiss }: InlineErrorProps) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md bg-rose-500/[0.07] px-3 py-2 text-meta ring-1 ring-rose-400/20 ring-inset"
    >
      <Icon name="alert" size={14} className="mt-0.5 text-rose-300" />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-rose-200">{title}</div>
        <div className="selectable font-mono text-micro break-words text-rose-200/70">{message}</div>
      </div>
      {onRetry && (
        <Button icon="refresh" onClick={onRetry}>
          Retry
        </Button>
      )}
      {onDismiss && <Button variant="ghost" icon="x" aria-label="Dismiss" title="Dismiss" onClick={onDismiss} />}
    </div>
  );
}
