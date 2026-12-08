import { useState } from 'react';
import type { WorkspaceSpace } from '@shared/domain';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { StatusDot } from '../../ui/StatusDot';
import { errorMessage } from '../../ui/remote';
import { AGENT_STATE } from './agent-state';
import { TerminalPane } from './TerminalPane';
import { selectSpace, useSelectedSpace, useWorkspaceSnapshot } from './workspace-store';

/**
 * Sagelight's own terminals: one Space per Start with Workspace as the terminal app, Claude first and any shells the
 * owner opens beside it. The Spaces list on the left shows what each Claude is doing.
 */
export function WorkspaceView() {
  const { snapshot, error } = useWorkspaceSnapshot();
  const selectedId = useSelectedSpace();
  const [actionError, setActionError] = useState<string | null>(null);
  const spaces = snapshot?.spaces ?? [];
  const space = spaces.find((candidate) => candidate.id === selectedId) ?? spaces[0] ?? null;

  const act = (work: () => Promise<unknown>) => {
    setActionError(null);
    work().catch((cause: unknown) => setActionError(errorMessage(cause)));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Workspace" meta={snapshot ? spaces.length : undefined}>
        {space && <SpaceActions key={space.id} space={space} act={act} />}
      </PageHeader>
      {(error !== null || actionError) && (
        <div className="border-b border-line-soft px-4 py-2">
          {error !== null && <InlineError title="Couldn’t read the Workspace" message={errorMessage(error)} />}
          {actionError && (
            <InlineError title="That didn’t work" message={actionError} onDismiss={() => setActionError(null)} />
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-60 shrink-0 flex-col border-r border-line-soft bg-panel">
          <ul aria-label="Spaces" className="min-h-0 flex-1 overflow-auto py-1">
            {spaces.map((candidate) => (
              <SpaceItem
                key={candidate.id}
                space={candidate}
                current={candidate.id === space?.id}
                onSelect={() => selectSpace(candidate.id)}
              />
            ))}
          </ul>
        </aside>
        {space ? (
          <SpaceTabs key={space.id} space={space} act={act} />
        ) : (
          snapshot && (
            <p className="m-auto max-w-sm text-center text-meta text-fg-faint">
              Start an item with Workspace as the terminal app (Settings → Start) to open Claude here.
            </p>
          )
        )}
      </div>
    </div>
  );
}

function SpaceItem({ space, current, onSelect }: { space: WorkspaceSpace; current: boolean; onSelect: () => void }) {
  const state = AGENT_STATE[space.agent];
  return (
    <li aria-current={current ? 'true' : undefined}>
      <button
        type="button"
        onClick={onSelect}
        title={space.folder}
        className={`flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors ${
          current ? 'bg-raised text-fg-strong' : 'text-fg hover:bg-hover'
        }`}
      >
        <span className="truncate text-meta font-medium">{space.name}</span>
        <span className="flex items-center gap-1.5 text-micro text-fg-muted">
          <StatusDot tone={state.tone} pulse={state.pulse} />
          {state.label}
          <span className="truncate text-fg-faint">· {space.folder.split('/').at(-1)}</span>
        </span>
      </button>
    </li>
  );
}

type Act = (work: () => Promise<unknown>) => void;

function SpaceActions({ space, act }: { space: WorkspaceSpace; act: Act }) {
  const [confirming, setConfirming] = useState(false);
  const running = space.tabs.filter((tab) => tab.alive).length;
  if (confirming) {
    return (
      <div role="group" aria-label="Confirm close" className="flex items-center gap-2 text-meta text-fg">
        <span>
          End {running} running {running === 1 ? 'terminal' : 'terminals'} and forget {space.name}?
        </span>
        <Button variant="danger" onClick={() => act(() => sagelight.workspace.closeSpace(space.id))}>
          End and close
        </Button>
        <Button variant="ghost" onClick={() => setConfirming(false)}>
          Cancel
        </Button>
      </div>
    );
  }
  return (
    <>
      {space.agent === 'ended' && (
        <Button
          variant="primary"
          icon="play"
          title={`Reopen the conversation with claude --resume in ${space.folder}`}
          onClick={() => act(() => sagelight.workspace.resume(space.id))}
        >
          Resume
        </Button>
      )}
      <Button
        variant="ghost"
        icon="x"
        onClick={() => (running > 0 ? setConfirming(true) : act(() => sagelight.workspace.closeSpace(space.id)))}
      >
        Close Space
      </Button>
    </>
  );
}

function SpaceTabs({ space, act }: { space: WorkspaceSpace; act: Act }) {
  const [chosen, setChosen] = useState<string | null>(null);
  // A closed or replaced tab falls back to the first, which is Claude when it runs.
  const tab = space.tabs.find((candidate) => candidate.id === chosen) ?? space.tabs[0] ?? null;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-stretch gap-0.5 border-b border-line-soft bg-panel px-2">
        <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-stretch gap-0.5">
          {space.tabs.map((candidate) => {
            const selected = candidate.id === tab?.id;
            return (
              <div
                key={candidate.id}
                className={`flex items-center gap-1 rounded-t pr-1 pl-2.5 text-meta ${
                  selected ? 'bg-canvas text-fg-strong' : 'text-fg-muted hover:bg-hover'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setChosen(candidate.id)}
                  className={candidate.alive ? '' : 'text-fg-faint line-through'}
                >
                  {candidate.title}
                </button>
                <Button
                  variant="ghost"
                  icon="x"
                  aria-label={`Close ${candidate.title}`}
                  title={`Close ${candidate.title}`}
                  onClick={() => act(() => sagelight.workspace.closeTab(candidate.id))}
                />
              </div>
            );
          })}
        </div>
        <Button
          variant="ghost"
          icon="plus"
          aria-label="+ Terminal"
          title={`Open a shell in ${space.folder}`}
          className="self-center"
          onClick={() => act(async () => setChosen(await sagelight.workspace.addShell(space.id)))}
        >
          Terminal
        </Button>
      </div>
      {tab ? (
        <TerminalPane key={tab.id} terminalId={tab.id} title={tab.title} alive={tab.alive} />
      ) : (
        <p className="m-auto max-w-sm text-center text-meta text-fg-faint">
          Claude has ended here. Resume picks the conversation up in {space.folder}.
        </p>
      )}
    </div>
  );
}
