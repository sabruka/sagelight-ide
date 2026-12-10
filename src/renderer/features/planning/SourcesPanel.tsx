import { useState, type ReactNode } from 'react';
import { LINK_KIND_LABEL, type PlanEdit, type PlanLinks, type PlanProjectView } from '@shared/planning';
import { suggestionsFor } from '@shared/planning-links';
import { Button } from '../../ui/Button';
import { useNow } from '../../ui/useNow';
import { TextField } from '../settings/fields';
import { EpicPicker } from './EpicPicker';
import { readLine } from './plan-ui';

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <h3 className="text-micro font-semibold tracking-wider text-fg-faint uppercase">{title}</h3>
      {children}
    </div>
  );
}

interface SourcesPanelProps {
  view: PlanProjectView;
  onEdit: (edit: PlanEdit) => void;
}

/** The project's title, epic and links, what each last read said, and the links its documents suggest. */
export function SourcesPanel({ view, onEdit }: SourcesPanelProps) {
  const { project, fileName } = view;
  const [changingEpic, setChangingEpic] = useState(false);
  const now = useNow();
  const setLinks = (links: PlanLinks) => onEdit({ type: 'set-links', links });
  const suggestions = suggestionsFor(project);
  const epic = project.reads.epic.status === 'ok' ? project.reads.epic.value : null;

  return (
    <section aria-label="Sources" className="grid grid-cols-1 gap-4 p-4">
      <Block title="Project">
        <TextField
          key={project.title}
          label="Project title"
          value={project.title}
          onCommit={(title) => onEdit({ type: 'set-title', title })}
        />
        <span className="selectable truncate font-mono text-micro text-fg-faint" title={fileName}>
          {fileName}
        </span>
      </Block>

      <Block title="Epic">
        {project.epicKey && !changingEpic ? (
          <div className="grid grid-cols-1 gap-0.5">
            <div className="flex items-center gap-2">
              <span className="font-mono text-meta text-fg-strong">{project.epicKey}</span>
              <span className="min-w-0 flex-1 truncate text-meta text-fg">{epic?.summary}</span>
              <Button variant="ghost" onClick={() => setChangingEpic(true)}>
                Change
              </Button>
            </div>
            <span className="text-micro text-fg-faint">
              {epic ? `${epic.status} · ${epic.children.length} tickets · ` : ''}
              {readLine(project.reads.epic, now)}
            </span>
          </div>
        ) : (
          <>
            <EpicPicker
              matches={[]}
              proposal={{ summary: project.title, projectKey: project.epicKey?.split('-')[0] ?? '' }}
              onPick={(picked) => {
                setChangingEpic(false);
                onEdit({ type: 'set-epic', epicKey: picked.key });
              }}
            />
            {changingEpic && (
              <div>
                <Button variant="ghost" onClick={() => setChangingEpic(false)}>
                  Keep {project.epicKey}
                </Button>
              </div>
            )}
          </>
        )}
      </Block>

      <Block title="PRD">
        <TextField
          key={project.links.prd ?? ''}
          label="PRD link"
          placeholder="https://docs.google.com/document/d/…"
          value={project.links.prd ?? ''}
          onCommit={(value) => setLinks({ ...project.links, prd: value || null })}
          className="font-mono"
        />
        {project.links.prd && (
          <span className="text-micro text-fg-faint">
            {project.reads.prd.status === 'ok' && project.reads.prd.value.status
              ? `Status ${project.reads.prd.value.status} · `
              : ''}
            {readLine(project.reads.prd, now)}
          </span>
        )}
      </Block>

      <Block title="RFC">
        <TextField
          key={project.links.rfc ?? ''}
          label="RFC link"
          placeholder="https://your-site.atlassian.net/wiki/…"
          value={project.links.rfc ?? ''}
          onCommit={(value) => setLinks({ ...project.links, rfc: value || null })}
          className="font-mono"
        />
        {project.links.rfc && (
          <span className="text-micro text-fg-faint">
            {project.reads.rfc.status === 'ok' && project.reads.rfc.value.status
              ? `Status ${project.reads.rfc.value.status} · `
              : ''}
            {readLine(project.reads.rfc, now)}
          </span>
        )}
      </Block>

      <Block title="Design">
        <ul className="grid grid-cols-1 gap-0.5">
          {project.links.design.map((url) => (
            <li key={url} className="flex items-center gap-1">
              {/* Shown, never opened: Planning only notes that a design exists. */}
              <span className="selectable min-w-0 flex-1 truncate font-mono text-micro text-fg" title={url}>
                {url}
              </span>
              <Button
                variant="ghost"
                icon="x"
                aria-label={`Remove design link ${url}`}
                title="Remove"
                onClick={() =>
                  setLinks({ ...project.links, design: project.links.design.filter((own) => own !== url) })
                }
              />
            </li>
          ))}
        </ul>
        <TextField
          key={project.links.design.length}
          label="Add design link"
          placeholder="Add a design or prototype link"
          value=""
          onCommit={(value) => value && setLinks({ ...project.links, design: [...project.links.design, value] })}
          className="font-mono"
        />
      </Block>

      {suggestions.length > 0 && (
        <Block title="Suggested links">
          <ul aria-label="Suggested links" className="grid grid-cols-1 gap-1">
            {suggestions.map((suggestion) => (
              <li key={suggestion.url} className="grid grid-cols-1 gap-0.5">
                <span className="truncate font-mono text-micro text-fg" title={suggestion.url}>
                  <span className="font-sans text-fg-strong">{LINK_KIND_LABEL[suggestion.kind]}</span> {suggestion.url}
                </span>
                <span className="flex items-center gap-1">
                  <span className="mr-auto text-micro text-fg-faint">from the {suggestion.from.toUpperCase()}</span>
                  <Button
                    icon="check"
                    aria-label={`Add ${suggestion.url}`}
                    onClick={() =>
                      setLinks(
                        suggestion.kind === 'design'
                          ? { ...project.links, design: [...project.links.design, suggestion.url] }
                          : { ...project.links, [suggestion.kind]: suggestion.url },
                      )
                    }
                  >
                    Add
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Dismiss ${suggestion.url}`}
                    onClick={() => onEdit({ type: 'dismiss', url: suggestion.url })}
                  >
                    Dismiss
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}
    </section>
  );
}
