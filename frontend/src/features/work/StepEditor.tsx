import { Trash2 } from "lucide-react";
import { useAgents } from "../../shared/queries";
import { StepSpec } from "../../shared/types";
import { Button, Field, Switch, TextArea } from "../../shared/ui";

const lines = (text: string) => text.split(/[\n,]/).map((t) => t.trim()).filter(Boolean);
/** 따옴표로 묶은 부분을 한 덩어리로 두고 명령을 나눈다. */
const splitCommand = (text: string) => [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
const joinCommand = (argv: string[]) => argv.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");

/** 고른 단계 하나의 자세한 설정. */
export function StepEditor({ step, steps, onChange, onRemove, onAfter }: { step: StepSpec; steps: StepSpec[]; onChange: (patch: Partial<StepSpec>) => void; onRemove: () => void; onAfter: (from: string, on: boolean) => void }) {
  const agents = useAgents().filter((a) => a.enabled), name = (id: string) => agents.find((a) => a.id === id)?.label ?? "담당 없음", others = steps.filter((s) => s.id !== step.id);
  return <div className="stack" key={step.id}>
    <Field label="담당">{(id) => <select id={id} value={step.agent} onChange={(e) => onChange({ agent: e.target.value })}>{!agents.some((a) => a.id === step.agent) && <option value={step.agent}>골라 주세요</option>}
      {agents.map((a) => <option key={a.id} value={a.id}>{a.label}{a.health.ok ? "" : " (연결 안 됨)"}</option>)}</select>}</Field>
    <Field label="할 일">{(id) => <TextArea id={id} minRows={4} value={step.instruction} onValue={(instruction) => onChange({ instruction })} />}</Field>
    {others.length > 0 && <fieldset className="after"><legend>먼저 끝나야 하는 단계</legend>{others.map((s) => <label key={s.id}><input type="checkbox" checked={step.after.includes(s.id)} onChange={(e) => onAfter(s.id, e.target.checked)} /><span className="clip">{name(s.agent)}: {s.instruction || "할 일 없음"}</span></label>)}</fieldset>}
    <Switch label="파일을 고치지 않는 일" hint="검토나 조사처럼 읽기만 하면 켜 주세요. 다른 단계와 함께 진행할 수 있습니다." checked={step.readonly} onChange={(readonly) => onChange({ readonly })} />
    <Switch label="시작 전에 결재 받기" checked={step.approval} onChange={(approval) => onChange({ approval })} />
    <details><summary>자세한 설정</summary><div className="stack">
      {!step.readonly && <Field label="고칠 파일이나 폴더" hint="한 줄에 하나씩. 겹치지 않는 단계끼리 동시에 진행합니다.">{(id) => <textarea id={id} rows={3} defaultValue={step.touches.join("\n")} onBlur={(e) => onChange({ touches: lines(e.target.value) })} />}</Field>}
      <Field label="통과 확인 명령" hint="예: python -m unittest. 실패하면 고쳐서 다시 하게 합니다.">{(id) => <input id={id} className="mono" defaultValue={joinCommand(step.verify?.argv ?? [])} onBlur={(e) => { const argv = splitCommand(e.target.value); onChange({ verify: argv.length ? { regex: "", timeout: 60, ...step.verify, argv } : null }); }} />}</Field>
      <Field label="다시 시도 횟수">{(id) => <input id={id} type="number" min={0} max={10} value={step.max_retries} onChange={(e) => onChange({ max_retries: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })} />}</Field></div></details>
    <Button variant="danger" className="fit" icon={<Trash2 size={16} />} onClick={onRemove}>이 단계 지우기</Button>
  </div>;
}
