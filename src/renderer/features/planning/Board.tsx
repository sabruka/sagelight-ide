import '@xyflow/react/dist/base.css';
import {
  Background,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  PLAN_STATE_LABEL,
  PLAN_STATES,
  type NodeStatus,
  type PlanEdge,
  type PlanEdit,
  type PlanNode,
  type PlanProject,
  type PlanState,
} from '@shared/planning';
import { Menu, type MenuItem } from '../../ui/Menu';
import { useNow } from '../../ui/useNow';
import { Confirm } from './Confirm';
import { HOLD_MS, HoldGesture, keepMeasured, shortDate, STATE_STYLE } from './plan-ui';

type PlanFlowNode = Node<{ node: PlanNode; status: NodeStatus | undefined; editing: boolean }, 'plan'>;

interface BoardActions {
  open: (id: string, element: HTMLElement) => void;
  drag: (id: string, x: number, y: number) => void;
  drop: (id: string, x: number, y: number) => void;
}

const Actions = createContext<BoardActions | null>(null);
const NowContext = createContext<Date>(new Date());

const toFlow = (project: PlanProject, editing: string | null): PlanFlowNode[] =>
  project.nodes.map((node) => ({
    id: node.id,
    type: 'plan',
    position: { x: node.x, y: node.y },
    data: { node, status: project.status[node.id], editing: node.id === editing },
    // Our own press-and-hold moves nodes; the pane never pans from one.
    className: 'nopan',
  }));

const FIT = { padding: '48px' as const };

const edgeId = (edge: PlanEdge) => `${edge.from}->${edge.to}`;

/** One step on the board: its name, its state's colour and since when. Click for its menu; hold 1s to move it. */
function PlanNodeView({ id, data }: NodeProps<PlanFlowNode>) {
  const actions = useContext(Actions);
  const now = useContext(NowContext);
  const flow = useReactFlow();
  const gesture = useRef(new HoldGesture());
  const timer = useRef<number | null>(null);
  const offset = useRef({ x: 0, y: 0 });
  const last = useRef({ x: 0, y: 0 });
  const [holding, setHolding] = useState(false);
  const state: PlanState = data.status?.state ?? 'not-started';
  const style = STATE_STYLE[state];

  const stopTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stopTimer, []);

  const toBoard = (event: { clientX: number; clientY: number }) =>
    flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const element = event.currentTarget;
    const pointerId = event.pointerId;
    const at = toBoard(event);
    const position = flow.getNode(id)?.position ?? { x: data.node.x, y: data.node.y };
    offset.current = { x: at.x - position.x, y: at.y - position.y };
    last.current = position;
    gesture.current.press(event.clientX, event.clientY);
    stopTimer();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (!gesture.current.held()) return;
      element.setPointerCapture(pointerId);
      setHolding(true);
    }, HOLD_MS);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!gesture.current.move(event.clientX, event.clientY)) return;
    const at = toBoard(event);
    last.current = { x: Math.round(at.x - offset.current.x), y: Math.round(at.y - offset.current.y) };
    actions?.drag(id, last.current.x, last.current.y);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    stopTimer();
    const outcome = gesture.current.release();
    setHolding(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (outcome === 'drop') actions?.drop(id, last.current.x, last.current.y);
    if (outcome === 'click') actions?.open(id, event.currentTarget);
  };

  const onPointerCancel = () => {
    stopTimer();
    gesture.current.release();
    setHolding(false);
  };

  return (
    <>
      <Handle type="target" position={Position.Left} />
      <button
        type="button"
        aria-label={`${data.node.label}, ${PLAN_STATE_LABEL[state]}`}
        data-state={state}
        title={data.status?.why}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            actions?.open(id, event.currentTarget);
          }
        }}
        className={`flex w-36 flex-col items-start gap-0.5 rounded-md border-l-4 px-2.5 py-1.5 text-left ring-1 ring-line transition-shadow outline-none select-none focus-visible:ring-accent-500 ${style.box} ${
          holding ? 'cursor-grabbing shadow-xl shadow-black/40 ring-accent-400' : 'cursor-pointer'
        } ${data.editing ? 'ring-2 ring-accent-500' : ''}`}
      >
        <span className="text-meta leading-tight font-medium text-fg-strong">{data.node.label}</span>
        <span className={`flex items-center gap-1 text-micro ${style.text}`}>
          <span aria-hidden className={`size-1.5 rounded-full ${style.dot}`} />
          {PLAN_STATE_LABEL[state]}
          {data.status && <span className="text-fg-faint">· {shortDate(data.status.since, now)}</span>}
        </span>
        {data.status?.manual && <span className="text-micro text-fg-faint">set by hand</span>}
      </button>
      <Handle type="source" position={Position.Right} />
    </>
  );
}

const NODE_TYPES = { plan: PlanNodeView };

interface NodeMenuProps {
  node: PlanNode;
  status: NodeStatus | undefined;
  onSet: (state: PlanState | null) => void;
  onEditNode: () => void;
}

/** A node's states, Back to detected and Edit node. Not Needed asks first. */
function NodeMenu({ node, status, onSet, onEditNode }: NodeMenuProps) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <div className="px-2">
        <Confirm
          label="Confirm Not Needed"
          question={`Mark ${node.label} Not Needed?`}
          variant="primary"
          onConfirm={() => onSet('not-needed')}
          onCancel={() => setConfirming(false)}
        />
      </div>
    );
  }
  const detected = status?.detected ?? (node.detector === 'manual' ? (node.initial ?? 'not-started') : null);
  const items: MenuItem[] = [
    ...PLAN_STATES.map((state): MenuItem => ({
      id: state,
      label: PLAN_STATE_LABEL[state],
      icon: status?.state === state ? 'check' : undefined,
      hint: state === 'not-needed' ? 'Set by hand only' : undefined,
      onSelect: () => (state === 'not-needed' ? setConfirming(true) : onSet(state)),
    })),
    {
      id: 'detected',
      label: 'Back to detected',
      icon: 'undo',
      disabled: !status?.manual,
      hint: status?.manual
        ? `Detected: ${detected ? PLAN_STATE_LABEL[detected] : 'not yet known'}`
        : 'Already following its detector',
      onSelect: () => onSet(null),
    },
    { id: 'edit', label: 'Edit node', icon: 'chevron-right', onSelect: onEditNode },
  ];
  return <Menu label={`${node.label} state`} items={items} />;
}

interface BoardProps {
  project: PlanProject;
  editing: string | null;
  onEdit: (edit: PlanEdit) => void;
  onEditNode: (id: string) => void;
  onSelectEdge: (edge: PlanEdge | null) => void;
}

function BoardInner({ project, editing, onEdit, onEditNode, onSelectEdge }: BoardProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<PlanFlowNode>(toFlow(project, editing));
  const [menu, setMenu] = useState<{ id: string; left: number; top: number } | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const now = useNow();

  // Fresh node objects keep the sizes React Flow measured: without them it hides every node until it measures again,
  // and its resize observer never fires for a node whose size did not change, so a refresh would blank the board.
  useEffect(() => setNodes((current) => keepMeasured(toFlow(project, editing), current)), [project, editing, setNodes]);

  // Fit the whole flow once its nodes have their sizes.
  const measured = useNodesInitialized();
  const { fitView } = useReactFlow();
  const fitted = useRef(false);
  useEffect(() => {
    if (!measured || fitted.current) return;
    fitted.current = true;
    void fitView(FIT);
  }, [measured, fitView]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as globalThis.Node)) setMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  const actions = useMemo<BoardActions>(
    () => ({
      open: (id, element) => {
        const box = container.current?.getBoundingClientRect();
        const rect = element.getBoundingClientRect();
        if (!box) return;
        setMenu({ id, left: rect.left - box.left, top: rect.bottom - box.top + 4 });
      },
      drag: (id, x, y) =>
        setNodes((current) => current.map((node) => (node.id === id ? { ...node, position: { x, y } } : node))),
      drop: (id, x, y) => onEdit({ type: 'move-node', nodeId: id, x, y }),
    }),
    [onEdit, setNodes],
  );

  const edges = useMemo<Edge[]>(
    () =>
      project.edges.map((edge) => ({
        id: edgeId(edge),
        source: edge.from,
        target: edge.to,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--fg-muted)' },
      })),
    [project.edges],
  );

  const menuNode = menu ? project.nodes.find((node) => node.id === menu.id) : undefined;

  return (
    <div ref={container} className="plan-board relative min-h-0 flex-1" data-popover-bounds>
      <Actions.Provider value={actions}>
        <NowContext.Provider value={now}>
          <ReactFlow<PlanFlowNode>
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            nodeTypes={NODE_TYPES}
            nodesDraggable={false}
            nodesFocusable={false}
            elementsSelectable
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            onConnect={(connection: Connection) =>
              onEdit({ type: 'add-edge', from: connection.source, to: connection.target })
            }
            onEdgeClick={(_event, edge) => onSelectEdge({ from: edge.source, to: edge.target })}
            onPaneClick={() => onSelectEdge(null)}
            fitView
            fitViewOptions={FIT}
            minZoom={0.3}
            maxZoom={1.6}
          >
            <Background gap={24} size={1} color="var(--line)" />
          </ReactFlow>
        </NowContext.Provider>
      </Actions.Provider>
      {menu && menuNode && (
        <div
          ref={menuRef}
          className="absolute z-30 w-max min-w-52 rounded-md bg-raised p-1 shadow-xl ring-1 shadow-black/50 ring-line"
          style={{ left: menu.left, top: menu.top }}
        >
          <NodeMenu
            node={menuNode}
            status={project.status[menuNode.id]}
            onSet={(state) => {
              setMenu(null);
              onEdit({ type: 'set-state', nodeId: menuNode.id, state });
            }}
            onEditNode={() => {
              setMenu(null);
              onEditNode(menuNode.id);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** The project's flow, drawn with React Flow. Arrows are added by dragging from a node's right handle to another. */
export function Board(props: BoardProps) {
  return (
    <ReactFlowProvider>
      <BoardInner {...props} />
    </ReactFlowProvider>
  );
}
