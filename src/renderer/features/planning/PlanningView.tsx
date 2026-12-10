import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlanEdge, PlanEdit, PlanProjectSummary, PlanProjectView, PlanRefresh } from '@shared/planning';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage, useRemote } from '../../ui/remote';
import { inputClass } from '../settings/fields';
import { Board } from './Board';
import { Confirm } from './Confirm';
import { NewProject } from './NewProject';
import { NodeEditor } from './NodeEditor';
import { visibleInterval } from './plan-ui';
import { SourcesPanel } from './SourcesPanel';

/** While the tab is shown, the open project re-reads its sources this often. */
const REFRESH_MS = 5 * 60_000;
const NEW_NODE_GAP = 170;

const loadList = () => sagelight.planning.list();

/** The project last open, kept while the owner visits other tabs. */
const lastOpen: { id: string | null } = { id: null };

const summaryOf = ({ project, fileName }: PlanProjectView): PlanProjectSummary => ({
  id: project.id,
  title: project.title,
  epicKey: project.epicKey,
  fileName,
});

/**
 * Planning: one project at a time, its flow on a board. It reads its sources when opened, on ↻, and every 5 minutes
 * while this tab and the window are shown.
 */
export function PlanningView() {
  const list = useRemote(loadList);
  const [chosen, setChosen] = useState<string | null>(lastOpen.id);
  const [wantsNew, setWantsNew] = useState(false);

  if (list.state.status !== 'ready') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader title="Planning" />
        <div className="px-4 py-3">
          {list.state.status === 'error' ? (
            <InlineError title="Couldn't list the projects" message={list.state.message} onRetry={list.retry} />
          ) : (
            <p className="text-meta text-fg-faint">Loading projects…</p>
          )}
        </div>
      </div>
    );
  }

  const summaries = list.state.value;
  const selected = summaries.some((summary) => summary.id === chosen) ? chosen : (summaries[0]?.id ?? null);

  if (wantsNew || selected === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader title="Planning" meta={summaries.length || undefined} />
        <div className="min-h-0 flex-1 overflow-auto">
          <NewProject
            onCreated={(created) => {
              list.replace([...summaries, summaryOf(created)]);
              setChosen(created.project.id);
              setWantsNew(false);
            }}
            onCancel={summaries.length ? () => setWantsNew(false) : undefined}
          />
        </div>
      </div>
    );
  }

  return (
    <ProjectPane
      key={selected}
      id={selected}
      summaries={summaries}
      onSelect={setChosen}
      onNew={() => setWantsNew(true)}
      onSummary={(summary) => list.replace(summaries.map((own) => (own.id === summary.id ? summary : own)))}
      onDeleted={() => {
        list.replace(summaries.filter((summary) => summary.id !== selected));
        setChosen(null);
      }}
    />
  );
}

interface ProjectPaneProps {
  id: string;
  summaries: readonly PlanProjectSummary[];
  onSelect: (id: string) => void;
  onNew: () => void;
  onSummary: (summary: PlanProjectSummary) => void;
  onDeleted: () => void;
}

/** One open project: its board, the editor or its sources beside it, and its reads on a timer. */
function ProjectPane({ id, summaries, onSelect, onNew, onSummary, onDeleted }: ProjectPaneProps) {
  useEffect(() => {
    lastOpen.id = id;
  }, [id]);
  const [view, setView] = useState<PlanProjectView | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [edge, setEdge] = useState<PlanEdge | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const live = useRef(true);
  const summaryChanged = useRef(onSummary);
  useEffect(() => {
    summaryChanged.current = onSummary;
  });

  /** A newer copy replaces the one shown; an older one (a slow refresh) does not. */
  const accept = useCallback((next: PlanProjectView) => {
    if (!live.current) return;
    setView((shown) => (!shown || next.project.updatedAt >= shown.project.updatedAt ? next : shown));
  }, []);

  const refresh = useCallback(
    async (kind: PlanRefresh = 'all') => {
      setRefreshing(true);
      try {
        accept(await sagelight.planning.refresh(id, kind));
      } catch (failure) {
        if (live.current) setError(errorMessage(failure));
      } finally {
        if (live.current) setRefreshing(false);
      }
    },
    [accept, id],
  );

  // Opening shows the project as saved, then reads its sources; then again every 5 minutes while the window is shown,
  // and on coming back to it. All of these leave the PRD, a Claude run, alone while its last read is fresh: only ↻
  // reads everything.
  useEffect(() => {
    live.current = true;
    sagelight.planning.open(id).then(
      (opened) => {
        accept(opened);
        void refresh('free');
      },
      (failure: unknown) => live.current && setError(errorMessage(failure)),
    );
    const stop = visibleInterval(
      () => void refresh('free'),
      () => void refresh('free'),
      REFRESH_MS,
    );
    return () => {
      live.current = false;
      stop();
    };
  }, [id, accept, refresh]);

  const edit = useCallback(
    async (change: PlanEdit) => {
      setError(null);
      try {
        const next = await sagelight.planning.edit({ id, edit: change });
        accept(next);
        if (change.type === 'set-title' || change.type === 'set-epic') summaryChanged.current(summaryOf(next));
        // A new link or epic is read straight away; an unchanged PRD is not read again.
        if (change.type === 'set-links' || change.type === 'set-epic') void refresh('free');
        if (change.type === 'add-node') setEditing(next.project.nodes.at(-1)?.id ?? null);
        if (change.type === 'delete-edge') setEdge(null);
      } catch (failure) {
        if (live.current) setError(errorMessage(failure));
      }
    },
    [accept, id, refresh],
  );

  const onEdit = useCallback((change: PlanEdit) => void edit(change), [edit]);

  const addNode = () => {
    if (!view) return;
    const { nodes } = view.project;
    const right = nodes.reduce((max, node) => Math.max(max, node.x), 0);
    const middle = nodes.length ? nodes.reduce((sum, node) => sum + node.y, 0) / nodes.length : 0;
    onEdit({ type: 'add-node', label: 'New step', x: right + NEW_NODE_GAP, y: Math.round(middle) });
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await sagelight.planning.remove(id);
      onDeleted();
    } catch (failure) {
      setError(errorMessage(failure));
      setDeleting(false);
    }
  };

  const project = view?.project ?? null;
  const label = (nodeId: string) => project?.nodes.find((node) => node.id === nodeId)?.label ?? nodeId;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Planning" meta={summaries.length}>
        <select
          aria-label="Project"
          value={id}
          onChange={(event) => onSelect(event.target.value)}
          className={`${inputClass} max-w-72`}
        >
          {summaries.map((summary) => (
            <option key={summary.id} value={summary.id}>
              {summary.epicKey ? `${summary.epicKey} · ${summary.title}` : summary.title}
            </option>
          ))}
        </select>
        <Button
          variant="ghost"
          icon="refresh"
          aria-label="Refresh"
          title="Read the PRD, RFC and epic again"
          spinning={refreshing}
          disabled={refreshing || !project}
          onClick={() => void refresh('all')}
        />
        <Button icon="plus" disabled={!project} onClick={addNode}>
          Add node
        </Button>
        <Button variant="ghost" disabled={!project} onClick={() => setConfirmDelete(true)}>
          Delete project
        </Button>
        <Button variant="primary" icon="plus" onClick={onNew}>
          New project
        </Button>
      </PageHeader>

      {error && (
        <div className="px-4 pt-3">
          <InlineError title="Planning" message={error} onDismiss={() => setError(null)} />
        </div>
      )}
      {confirmDelete && view && (
        <div className="border-b border-line-soft px-4">
          <Confirm
            label="Confirm delete project"
            question={`Delete ${view.project.title}? Its file ${view.fileName} goes too.`}
            confirmLabel="Delete"
            busy={deleting}
            onConfirm={() => void remove()}
            onCancel={() => setConfirmDelete(false)}
          />
        </div>
      )}

      {view && project ? (
        <div className="flex min-h-0 flex-1">
          <Board project={project} editing={editing} onEdit={onEdit} onEditNode={setEditing} onSelectEdge={setEdge} />
          <aside className="w-80 shrink-0 overflow-auto border-l border-line-soft bg-panel">
            {edge && (
              <div className="flex items-center gap-2 border-b border-line-soft px-4 py-2 text-meta text-fg">
                <span className="min-w-0 flex-1 truncate">
                  Arrow {label(edge.from)} → {label(edge.to)}
                </span>
                <Button variant="danger" onClick={() => onEdit({ type: 'delete-edge', from: edge.from, to: edge.to })}>
                  Delete arrow
                </Button>
              </div>
            )}
            {editing ? (
              <NodeEditor
                key={editing}
                project={project}
                nodeId={editing}
                onEdit={onEdit}
                onClose={() => setEditing(null)}
              />
            ) : (
              <SourcesPanel view={view} onEdit={onEdit} />
            )}
          </aside>
        </div>
      ) : (
        !error && <p className="px-4 py-3 text-meta text-fg-faint">Opening…</p>
      )}
    </div>
  );
}
