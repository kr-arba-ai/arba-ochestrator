import { Background, Controls, Edge, Handle, MarkerType, Node, NodeProps, NodeTypes, Position, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ShieldCheck, Stamp } from "lucide-react";
import { memo, useEffect, useMemo } from "react";
import { useAgentName } from "../../shared/queries";
import { Step, StepSpec } from "../../shared/types";
import { StepBadge } from "../../shared/ui";
import { useTheme } from "../../app/theme";
import { autoPlace, NODE_W, Places } from "./graph";

type AnyStep = StepSpec & Partial<Step>;
type StepNode = Node<{ step: AnyStep; name: string; editable: boolean }, "step">;

const StepCard = memo(function StepCard({ data, selected }: NodeProps<StepNode>) {
  const { step, name, editable } = data;
  return <div className={`flow-step ${step.status ?? ""} ${selected ? "on" : ""}`}>
    <Handle type="target" position={Position.Left} isConnectable={editable} />
    <div className="flow-head"><b className="clip">{name || "담당 없음"}</b>{step.status ? <StepBadge status={step.status} /> : <span className="row" style={{ gap: 4 }}>{step.approval && <Stamp size={14} aria-label="시작 전 결재" />}{step.verify && <ShieldCheck size={14} aria-label="통과 확인" />}</span>}</div>
    <p>{step.instruction || "할 일을 적어 주세요"}</p>
    <Handle type="source" position={Position.Right} isConnectable={editable} />
  </div>;
});
const TYPES: NodeTypes = { step: StepCard };

interface Props {
  steps: AnyStep[]; places?: Places; selected: string | null; onSelect: (id: string | null) => void;
  edit?: { onPlace: (id: string, at: { x: number; y: number }) => void; onConnect: (from: string, to: string) => void; onDisconnect: (from: string, to: string) => void; onRemove: (ids: string[]) => void };
}
export const Canvas = (props: Props) => <ReactFlowProvider><Flow {...props} /></ReactFlowProvider>;

/** 단계와 연결을 그리는 캔버스. 원본은 언제나 steps 이고, 캔버스는 옮긴 위치만 따로 기억한다. */
function Flow({ steps, places, selected, onSelect, edit }: Props) {
  const name = useAgentName(), theme = useTheme((s) => s.theme), { fitView } = useReactFlow();
  const auto = useMemo(() => autoPlace(steps), [steps]);
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>([]);
  useEffect(() => {
    setNodes((old) => steps.map((step) => ({
      ...old.find((n) => n.id === step.id), id: step.id, type: "step", width: NODE_W, selected: step.id === selected,
      position: places?.[step.id] ?? auto[step.id], data: { step, name: step.agent ? name(step.agent) : "", editable: !!edit },
    })));
    // name 은 구성원 목록이 바뀔 때만 의미가 바뀐다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, places, auto, selected, !!edit, name("")]);
  const ids = steps.map((s) => s.id).join();
  useEffect(() => { const t = window.setTimeout(() => fitView({ padding: 0.16, maxZoom: 1 }), 60); return () => window.clearTimeout(t); }, [ids, fitView]);

  const edges: Edge[] = steps.flatMap((s) => s.after.map((from) => ({
    id: `${from}>${s.id}`, source: from, target: s.id, animated: s.status === "running", markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 }, deletable: !!edit,
  })));
  return <ReactFlow nodes={nodes} edges={edges} nodeTypes={TYPES} onNodesChange={onNodesChange} colorMode={theme} proOptions={{ hideAttribution: false }}
    nodesDraggable={!!edit} nodesConnectable={!!edit} minZoom={0.25} maxZoom={1.6} fitView fitViewOptions={{ padding: 0.16, maxZoom: 1 }} deleteKeyCode={edit ? ["Delete", "Backspace"] : null}
    onNodeClick={(_, n) => onSelect(n.id)} onPaneClick={() => onSelect(null)} onNodeDragStop={(_, n) => edit?.onPlace(n.id, n.position)}
    onConnect={(c) => edit?.onConnect(c.source, c.target)} onNodesDelete={(gone) => edit?.onRemove(gone.map((n) => n.id))}
    onEdgesDelete={(gone) => gone.forEach((e) => edit?.onDisconnect(e.source, e.target))}>
    <Background gap={22} /><Controls showInteractive={false} /></ReactFlow>;
}
