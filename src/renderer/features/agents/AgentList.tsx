import type { ReactNode } from 'react';
import type { AgentFile } from '@shared/domain';

const MAX_TOOL_CHIPS = 3;

interface AgentListProps {
  agents: readonly AgentFile[];
  selected: string | null;
  unsaved: ReadonlySet<string>;
  onSelect: (fileName: string) => void;
}

export function AgentList({ agents, selected, unsaved, onSelect }: AgentListProps) {
  return (
    <ul aria-label="Agents" className="min-h-0 flex-1 overflow-auto">
      {agents.map((file) => (
        <li key={file.fileName} className="border-b border-neutral-800/70">
          <button
            type="button"
            aria-current={file.fileName === selected ? 'true' : undefined}
            onClick={() => onSelect(file.fileName)}
            className={`w-full px-3 py-2 text-left transition-colors ${
              file.fileName === selected ? 'bg-neutral-800' : 'hover:bg-neutral-800/50'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="truncate font-medium text-neutral-100">
                {file.valid ? file.definition.name : file.fileName}
              </span>
              {unsaved.has(file.fileName) && (
                <span title="Unsaved changes" className="text-sky-400">
                  ●
                </span>
              )}
              {!file.valid && (
                <span className="ml-auto shrink-0 rounded bg-red-900/60 px-1.5 text-[10px] font-semibold tracking-wide text-red-200 uppercase">
                  Invalid
                </span>
              )}
            </div>
            {file.valid ? <AgentSummary file={file} /> : <p className="mt-1 text-xs text-red-400">{file.error}</p>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function AgentSummary({ file }: { file: Extract<AgentFile, { valid: true }> }) {
  const { description, model, tools } = file.definition;
  const shown = tools.slice(0, MAX_TOOL_CHIPS);
  return (
    <>
      <p className="mt-0.5 line-clamp-2 text-xs text-neutral-400">{description}</p>
      {(model !== null || tools.length > 0) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {model !== null && <Chip className="bg-sky-950 text-sky-300">{model}</Chip>}
          {shown.map((tool) => (
            <Chip key={tool} title={tool} className="bg-neutral-800 text-neutral-300">
              {tool.split('__').at(-1)}
            </Chip>
          ))}
          {tools.length > shown.length && (
            <Chip title={tools.slice(shown.length).join('\n')} className="bg-neutral-800 text-neutral-500">
              +{tools.length - shown.length}
            </Chip>
          )}
        </div>
      )}
    </>
  );
}

function Chip({ children, className, title }: { children: ReactNode; className: string; title?: string }) {
  return (
    <span title={title} className={`max-w-full truncate rounded px-1.5 py-0.5 font-mono text-[10px] ${className}`}>
      {children}
    </span>
  );
}
