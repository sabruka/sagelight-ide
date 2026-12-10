import { useState, type ReactNode } from 'react';
import {
  DETECTOR_INFO,
  DETECTORS,
  LINK_KIND_LABEL,
  LINK_KINDS,
  nodeWords,
  PLAN_STATE_LABEL,
  type Detector,
  type LinkKind,
  type PlanEdit,
  type PlanProject,
} from '@shared/planning';
import { Button } from '../../ui/Button';
import { useNow } from '../../ui/useNow';
import { inputClass, TextField } from '../settings/fields';
import { Confirm } from './Confirm';
import { formatWords, parseWords, shortDate, STATE_STYLE } from './plan-ui';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1">
      <span className="text-micro text-fg-faint">{label}</span>
      {children}
    </div>
  );
}

interface NodeEditorProps {
  project: PlanProject;
  nodeId: string;
  onEdit: (edit: PlanEdit) => void;
  onClose: () => void;
}

/** One node's name, detector, match words and arrows, and deleting it. */
export function NodeEditor({ project, nodeId, onEdit, onClose }: NodeEditorProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const now = useNow();
  const node = project.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return null;
  const status = project.status[node.id];
  const label = (id: string) => project.nodes.find((candidate) => candidate.id === id)?.label ?? id;
  const outgoing = project.edges.filter((edge) => edge.from === node.id);
  const incoming = project.edges.filter((edge) => edge.to === node.id);
  const targets = project.nodes.filter(
    (candidate) => candidate.id !== node.id && !outgoing.some((edge) => edge.to === candidate.id),
  );
  const info = DETECTOR_INFO[node.detector];

  return (
    <section aria-label="Edit node" className="grid grid-cols-1 gap-3 p-4">
      <div className="flex items-center gap-2">
        <h2 className="font-display text-ui font-semibold text-fg-strong">Edit node</h2>
        <Button
          variant="ghost"
          icon="x"
          aria-label="Close editor"
          title="Close"
          className="ml-auto"
          onClick={onClose}
        />
      </div>

      <Row label="Name">
        <TextField
          key={node.label}
          label="Node name"
          value={node.label}
          onCommit={(value) => onEdit({ type: 'rename-node', nodeId: node.id, label: value })}
        />
      </Row>

      {status && (
        <p className="text-micro text-fg-muted">
          <span className={STATE_STYLE[status.state].text}>{PLAN_STATE_LABEL[status.state]}</span> since{' '}
          {shortDate(status.since, now)}
          {status.manual ? ', set by hand. ' : '. '}
          {status.why}
        </p>
      )}

      <Row label="Detector">
        <select
          aria-label="Detector"
          value={node.detector}
          onChange={(event) =>
            onEdit({ type: 'set-detector', nodeId: node.id, detector: event.target.value as Detector })
          }
          className={inputClass}
        >
          {DETECTORS.map((detector) => (
            <option key={detector} value={detector}>
              {DETECTOR_INFO[detector].label}
            </option>
          ))}
        </select>
        <span className="text-micro text-fg-faint">{info.description}</span>
      </Row>

      {node.detector === 'after-node' && (
        <Row label="Follows">
          <select
            aria-label="Follows"
            value={node.after ?? ''}
            onChange={(event) => onEdit({ type: 'set-after', nodeId: node.id, after: event.target.value || null })}
            className={inputClass}
          >
            <option value="">Pick a node</option>
            {project.nodes
              .filter((candidate) => candidate.id !== node.id)
              .map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label}
                </option>
              ))}
          </select>
        </Row>
      )}

      {node.detector === 'link-present' && (
        <Row label="Link kind">
          <select
            aria-label="Link kind"
            value={node.link ?? 'design'}
            onChange={(event) =>
              onEdit({ type: 'set-link-kind', nodeId: node.id, link: event.target.value as LinkKind })
            }
            className={inputClass}
          >
            {LINK_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {LINK_KIND_LABEL[kind]}
              </option>
            ))}
          </select>
        </Row>
      )}

      {info.words.map((list) => {
        const words = formatWords(nodeWords(node, list.key));
        return (
          <Row key={list.key} label={`${list.label}, comma-separated`}>
            <TextField
              key={words}
              label={list.label}
              value={words}
              onCommit={(value) =>
                onEdit({ type: 'set-words', nodeId: node.id, key: list.key, words: parseWords(value) })
              }
            />
          </Row>
        );
      })}

      <Row label="Arrows">
        <ul aria-label="Arrows" className="grid grid-cols-1 gap-0.5">
          {incoming.map((edge) => (
            <li key={`in-${edge.from}`} className="flex items-center gap-2 text-meta text-fg">
              <span className="min-w-0 flex-1 truncate">
                {label(edge.from)} → <span className="text-fg-strong">{node.label}</span>
              </span>
              <Button
                variant="ghost"
                icon="x"
                aria-label={`Delete arrow from ${label(edge.from)} to ${node.label}`}
                title="Delete arrow"
                onClick={() => onEdit({ type: 'delete-edge', from: edge.from, to: edge.to })}
              />
            </li>
          ))}
          {outgoing.map((edge) => (
            <li key={`out-${edge.to}`} className="flex items-center gap-2 text-meta text-fg">
              <span className="min-w-0 flex-1 truncate">
                <span className="text-fg-strong">{node.label}</span> → {label(edge.to)}
              </span>
              <Button
                variant="ghost"
                icon="x"
                aria-label={`Delete arrow from ${node.label} to ${label(edge.to)}`}
                title="Delete arrow"
                onClick={() => onEdit({ type: 'delete-edge', from: edge.from, to: edge.to })}
              />
            </li>
          ))}
          {incoming.length + outgoing.length === 0 && <li className="text-micro text-fg-faint">No arrows yet.</li>}
        </ul>
        <select
          aria-label="Add arrow to"
          value=""
          onChange={(event) =>
            event.target.value && onEdit({ type: 'add-edge', from: node.id, to: event.target.value })
          }
          className={inputClass}
        >
          <option value="">Add an arrow to…</option>
          {targets.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.label}
            </option>
          ))}
        </select>
      </Row>

      {confirmDelete ? (
        <Confirm
          label="Confirm delete node"
          question={`Delete ${node.label} and its arrows?`}
          confirmLabel="Delete"
          onConfirm={() => {
            setConfirmDelete(false);
            onEdit({ type: 'delete-node', nodeId: node.id });
            onClose();
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : (
        <div>
          <Button variant="danger" icon="x" onClick={() => setConfirmDelete(true)}>
            Delete node
          </Button>
        </div>
      )}
    </section>
  );
}
