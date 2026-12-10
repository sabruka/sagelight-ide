import { useCallback, useState, type FormEvent } from 'react';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { Kbd } from '../../ui/Kbd';
import { Popover } from '../../ui/Popover';
import { errorMessage } from '../../ui/remote';

/** "Add a Ticket/PR": a PR link or Jira key, read through GitHub or the Jira API (no Claude run), added and pinned. */
export function AddReference() {
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => {
    if (adding) return;
    setOpen(false);
    setError(null);
  }, [adding]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (adding || reference.trim() === '') return;
    setAdding(true);
    setError(null);
    try {
      await sagelight.intake.addReference({ reference });
      setReference('');
      setOpen(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setAdding(false);
    }
  };

  return (
    <Popover
      open={open}
      onClose={close}
      align="start"
      anchor={
        <Button icon="plus" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
          Add a Ticket/PR
        </Button>
      }
    >
      <form onSubmit={(event) => void submit(event)} className="flex w-96 flex-col gap-1.5 p-1.5">
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            aria-label="PR link or Jira ticket"
            value={reference}
            readOnly={adding}
            onChange={(event) => {
              setReference(event.target.value);
              setError(null);
            }}
            maxLength={2000}
            placeholder="GitHub PR link, or Jira key like PLAT-123"
            spellCheck={false}
            aria-invalid={error !== null}
            className="h-6 min-w-0 flex-1 rounded bg-canvas px-2 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint read-only:text-fg-muted focus:ring-accent-500 aria-invalid:ring-bad/60"
          />
          <Button
            type="submit"
            variant="primary"
            icon={adding ? 'refresh' : 'plus'}
            spinning={adding}
            disabled={reference.trim() === ''}
          >
            {adding ? 'Adding' : 'Add'}
          </Button>
        </div>
        {error !== null ? (
          <p role="alert" className="px-0.5 text-micro text-bad">
            {error}
          </p>
        ) : (
          <p className="flex items-center gap-1.5 px-0.5 text-micro text-fg-faint">
            Read straight from GitHub or Jira, then pinned at the top <Kbd>↵</Kbd> add <Kbd>Esc</Kbd> close
          </p>
        )}
      </form>
    </Popover>
  );
}
