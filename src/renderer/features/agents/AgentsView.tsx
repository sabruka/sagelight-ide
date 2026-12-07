import { useState } from 'react';
import { sagelight } from '../../api';
import { AgentEditor, Button } from './AgentEditor';
import { AgentList } from './AgentList';
import { errorText, useAgents } from './useAgents';

const NEW_AGENT_TEMPLATE = `---
name: my-agent
description: One line on what this agent does and when to use it.
tools: Read, Grep, Glob
model: claude-sonnet-5-5
---

You are ...
`;

/** Drafts are keyed by file name; this key cannot be one, so it holds the new, unsaved agent. */
const NEW_KEY = 'new';

type Selection = { kind: 'file'; fileName: string } | { kind: 'new' };

/** IDE-style master/detail over the owner's agents folder. */
export function AgentsView() {
  const { agents, loadError } = useAgents();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [folderError, setFolderError] = useState<string | null>(null);

  if (agents === null) {
    return <p className="p-6 text-neutral-500">{loadError ? `Could not load agents: ${loadError}` : 'Loading…'}</p>;
  }

  const first = agents[0];
  const current: Selection | null = selection ?? (first ? { kind: 'file', fileName: first.fileName } : null);
  const file = current?.kind === 'file' ? (agents.find((agent) => agent.fileName === current.fileName) ?? null) : null;
  const key = current?.kind === 'new' ? NEW_KEY : (file?.fileName ?? null);
  const unsaved = new Set(
    agents
      .filter((agent) => (drafts[agent.fileName] ?? agent.content) !== agent.content)
      .map((agent) => agent.fileName),
  );

  const dropDraft = (draftKey: string) => setDrafts(({ [draftKey]: _dropped, ...rest }) => rest);

  const openFolder = () => {
    setFolderError(null);
    sagelight.agents.revealFolder().catch((error: unknown) => setFolderError(errorText(error)));
  };

  return (
    <div className="flex h-full">
      <aside className="flex w-72 shrink-0 flex-col border-r border-neutral-800 bg-neutral-900/40">
        <header className="flex items-center gap-1.5 border-b border-neutral-800 px-3 py-2">
          <h1 className="flex-1 text-xs font-semibold tracking-widest text-neutral-400 uppercase">Agents</h1>
          <Button onClick={() => setSelection({ kind: 'new' })}>New agent</Button>
          <Button onClick={openFolder}>Open folder</Button>
        </header>
        {folderError && (
          <p role="alert" className="px-3 py-1.5 text-xs text-red-400">
            Could not open the folder: {folderError}
          </p>
        )}
        <AgentList
          agents={agents}
          selected={file?.fileName ?? null}
          unsaved={unsaved}
          onSelect={(fileName) => setSelection({ kind: 'file', fileName })}
        />
      </aside>
      {key === null ? (
        <p className="p-6 text-neutral-500">No agent selected. Create one with New agent.</p>
      ) : (
        <AgentEditor
          key={key}
          file={file}
          text={drafts[key] ?? file?.content ?? NEW_AGENT_TEMPLATE}
          takenFileNames={new Set(agents.map((agent) => agent.fileName))}
          onChange={(text) => setDrafts((all) => ({ ...all, [key]: text }))}
          onSaved={(fileName) => {
            dropDraft(key);
            setSelection({ kind: 'file', fileName });
          }}
          onDeleted={() => {
            dropDraft(key);
            setSelection(null);
          }}
        />
      )}
    </div>
  );
}
