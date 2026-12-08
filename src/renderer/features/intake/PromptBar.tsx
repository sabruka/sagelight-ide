import { useState, type KeyboardEvent, type RefObject } from 'react';
import type { AssistantAnswer } from '@shared/ipc';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { errorMessage } from '../../ui/remote';
import { answerFooter } from './answer';

type Phase =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'answered'; result: AssistantAnswer }
  | { state: 'failed'; message: string };

interface PromptBarProps {
  /** Intake focuses the field on `/`. */
  inputRef: RefObject<HTMLInputElement>;
}

/**
 * The "> " bar under Intake: a question for Claude, which may answer and add Jira issues or Slack messages to Pinned.
 * One question at a time; Stop aborts it. The answer shows above the bar until closed or replaced.
 */
export function PromptBar({ inputRef }: PromptBarProps) {
  const [prompt, setPrompt] = useState('');
  const [phase, setPhase] = useState<Phase>({ state: 'idle' });
  const running = phase.state === 'running';

  const send = async () => {
    const question = prompt.trim();
    if (question === '' || running) return;
    setPhase({ state: 'running' });
    try {
      const result = await sagelight.assistant.ask({ prompt: question });
      setPhase({ state: 'answered', result });
      setPrompt('');
    } catch (error) {
      setPhase({ state: 'failed', message: errorMessage(error) });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return (
    <div className="shrink-0 border-t border-line-soft bg-panel">
      {phase.state === 'answered' && (
        <section
          aria-label="Claude's answer"
          className="relative max-h-[33vh] overflow-y-auto border-b border-line-soft px-4 py-3 pr-10"
        >
          <Button
            variant="ghost"
            icon="x"
            aria-label="Close the answer"
            title="Close the answer"
            onClick={() => setPhase({ state: 'idle' })}
            className="absolute top-2 right-2"
          />
          <div className="selectable text-meta whitespace-pre-wrap text-fg">{phase.result.answer}</div>
          {answerFooter(phase.result).map((line) => (
            <p key={line} className="mt-2 text-meta text-fg-muted">
              {line}
            </p>
          ))}
        </section>
      )}
      <div className="flex h-9 items-center gap-2 px-4">
        <span className="font-mono text-meta text-accent-300 select-none">{'>'}</span>
        <input
          ref={inputRef}
          aria-label="Ask Claude"
          value={prompt}
          readOnly={running}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={2000}
          placeholder="Ask Claude about your work, or to add a ticket or thread (/)"
          spellCheck={false}
          className="h-7 min-w-0 flex-1 bg-transparent font-mono text-meta text-fg-strong outline-none placeholder:text-fg-faint read-only:text-fg-muted"
        />
        {running && (
          <>
            <Icon name="refresh" size={13} className="animate-spin text-fg-muted" />
            <Button icon="x" onClick={() => void sagelight.assistant.stop()}>
              Stop
            </Button>
          </>
        )}
      </div>
      {phase.state === 'failed' && (
        <div className="px-4 pb-2">
          <InlineError
            title="Claude couldn't answer"
            message={phase.message}
            onDismiss={() => setPhase({ state: 'idle' })}
          />
        </div>
      )}
    </div>
  );
}
