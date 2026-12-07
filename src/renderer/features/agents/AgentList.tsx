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
        <li key={file.fileName} className="border-b border-line-soft">
          <button
            type="button"
            aria-current={file.fileName === selected ? 'true' : undefined}
            onClick={() => onSelect(file.fileName)}
            className={`w-full px-3 py-2 text-left transition-colors ${
              file.fileName === selected ? 'bg-raised' : 'hover:bg-hover'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="truncate font-medium text-fg-strong">
                {file.valid ? file.definition.name : file.fileName}
              </span>
              {unsaved.has(file.fileName) && (
                <span title="Unsaved changes" className="text-accent-300">
                  ●
                </span>
              )}
              {!file.valid && (
                <span className="ml-auto shrink-0 rounded bg-bad/15 px-1.5 text-[10px] font-semibold tracking-wide text-bad uppercase">
                  Invalid
                </span>
              )}
            </div>
            {file.valid ? <AgentSummary file={file} /> : <p className="mt-1 text-xs text-bad">{file.error}</p>}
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
      <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{description}</p>
      {(model !== null || tools.length > 0) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {model !== null && <Chip className="bg-accent-900 text-accent-200">{model}</Chip>}
          {shown.map((tool) => (
            <Chip key={tool} title={tool} className="bg-raised text-fg">
              {tool.split('__').at(-1)}
            </Chip>
          ))}
          {tools.length > shown.length && (
            <Chip title={tools.slice(shown.length).join('\n')} className="bg-raised text-fg-muted">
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
