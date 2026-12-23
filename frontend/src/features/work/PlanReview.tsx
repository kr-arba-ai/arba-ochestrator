import { Plus, Trash2 } from "lucide-react";
import { useAgents } from "../../shared/queries";
import { StepSpec } from "../../shared/types";
import { Button, TextArea } from "../../shared/ui";
import { newStep } from "./actions";

/** 실행 전에 단계와 담당을 확인하고 고치는 목록. */
export function PlanReview({ steps, onChange }: { steps: StepSpec[]; onChange: (steps: StepSpec[]) => void }) {
  const agents = useAgents().filter((a) => a.enabled);
  const edit = (id: string, patch: Partial<StepSpec>) => onChange(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  /** 지운 단계를 기다리던 단계는 그 앞 단계를 기다리게 한다. */
  const remove = (gone: StepSpec) => onChange(steps.filter((s) => s.id !== gone.id).map((s) => (s.after.includes(gone.id) ? { ...s, after: [...new Set([...s.after.filter((a) => a !== gone.id), ...gone.after])] } : s)));
  const add = () => { let n = steps.length + 1; while (steps.some((s) => s.id === `s${n}`)) n++; onChange([...steps, newStep(agents.find((a) => a.health.ok)?.id ?? agents[0]?.id ?? "", "", n, steps.length ? [steps[steps.length - 1].id] : [])]); };
  return <div className="plan"><ol>{steps.map((s, i) => (
    <li key={s.id}>
      <div className="row"><span className="plan-no num">{i + 1}</span>
        <select aria-label={`${i + 1}단계 담당`} value={s.agent} onChange={(e) => edit(s.id, { agent: e.target.value })}>{agents.map((a) => <option key={a.id} value={a.id}>{a.label}{a.health.ok ? "" : " (연결 안 됨)"}</option>)}</select>
        <Button variant="quiet" small aria-label={`${i + 1}단계 지우기`} icon={<Trash2 size={16} />} disabled={steps.length === 1} onClick={() => remove(s)} /></div>
      <TextArea aria-label={`${i + 1}단계 할 일`} minRows={2} maxRows={8} placeholder="이 단계에서 할 일" value={s.instruction} onValue={(instruction) => edit(s.id, { instruction })} />
      {i > 0 && <small>{s.after.length ? `${s.after.map((a) => `${steps.findIndex((x) => x.id === a) + 1}단계`).join(", ")}가 끝나면 시작` : "기다리지 않고 바로 시작"}</small>}
    </li>))}</ol><Button small icon={<Plus size={16} />} onClick={add}>단계 추가</Button></div>;
}
