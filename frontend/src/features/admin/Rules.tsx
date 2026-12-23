import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FormEvent, ReactNode, useState } from "react";
import { api } from "../../shared/api";
import { useAgents } from "../../shared/queries";
import { Button, Field, Loaded, Switch, toast, toastError } from "../../shared/ui";

type Policy = Record<string, string[] | number | string | boolean>;
interface RulesData { policy: Policy; monthly_usd: number; forbid_self: boolean; hold_after: number; planner: string; auth_mode: "local" | "password" }
const LISTS: Record<string, [string, string]> = {
  ask_tools: ["결재가 필요한 도구", "이 도구를 쓰기 직전에 사람에게 묻습니다"], deny_tools: ["막을 도구", "아예 쓸 수 없습니다. write_* 처럼 별표를 쓸 수 있습니다"],
  allow_tools: ["허용할 도구", "비우면 막을 도구만 빼고 모두 허용합니다"], command_allow: ["실행해도 되는 명령", "run_command 도구로 돌릴 수 있는 프로그램 이름입니다"],
};
const NUMBERS: Record<string, [string, number, number, number]> = {
  max_parallel: ["동시에 진행할 단계", 1, 10, 1], max_workflow_steps: ["업무 하나의 단계 수", 1, 100, 1], max_step_retries: ["단계마다 다시 시도", 0, 10, 1],
  max_tool_calls_per_step: ["단계마다 도구 사용", 1, 100, 1], max_cost_usd_per_task: ["업무 하나의 비용(달러, 0은 제한 없음)", 0, 10000, 0.1], approval_timeout_sec: ["도구 결재를 기다리는 시간(초)", 30, 86400, 30],
};

export function Rules() {
  const query = useQuery({ queryKey: ["rules"], queryFn: () => api.get<RulesData>("/admin/rules"), staleTime: 0, refetchOnWindowFocus: false });
  return <Loaded query={query}>{(d) => <Form key={query.dataUpdatedAt} data={d} />}</Loaded>;
}

const Part = ({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) => <section className="card pad rules-part"><div><h2>{title}</h2>{lead && <p className="hint">{lead}</p>}</div><div className="stack">{children}</div></section>;

function Form({ data }: { data: RulesData }) {
  const [p, setP] = useState(data.policy), [budget, setBudget] = useState(String(data.monthly_usd)), [self, setSelf] = useState(data.forbid_self), [planner, setPlanner] = useState(data.planner), [hold, setHold] = useState(String(data.hold_after)), agents = useAgents(), client = useQueryClient();
  const set = (key: string, value: Policy[string]) => setP((old) => ({ ...old, [key]: value })), list = (key: string) => p[key] as string[];
  const save = useMutation({
    // 바꾼 것만 보낸다. 이전 버전에서 그 사이에 바꾼 다른 규칙을 덮어쓰지 않기 위해서다.
    mutationFn: () => api.put("/admin/rules", {
      policy: Object.fromEntries(Object.entries(p).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(data.policy[k]))),
      ...(Number(budget) !== data.monthly_usd && { monthly_usd: Number(budget) }), ...(Number(hold) !== data.hold_after && { hold_after: Number(hold) }), ...(self !== data.forbid_self && { forbid_self: self }), ...(planner !== data.planner && { planner }),
    }),
    onSuccess: () => { toast("규칙을 저장했습니다. 다음 단계부터 적용됩니다"); client.invalidateQueries({ queryKey: ["rules"] }); }, onError: toastError,
  });
  return <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
    <Part title="감독" lead="업무를 단계로 나누고 담당을 고르는 역할을 누구의 두뇌로 할지 정합니다."><Field label="계획을 세울 구성원">{(id) => <select id={id} value={planner} onChange={(e) => setPlanner(e.target.value)}>{!agents.some((a) => a.id === planner) && <option value={planner}>{planner}</option>}{agents.map((a) => <option key={a.id} value={a.id}>{a.label}{a.health.ok ? "" : " (연결 안 됨)"}</option>)}</select>}</Field></Part>
    <Part title="결재와 도구" lead="로컬 모델과 API 구성원이 쓰는 도구에 적용됩니다. 구독 프로그램은 아래 '구독 프로그램'의 규칙을 따릅니다.">
      {Object.entries(LISTS).map(([k, [label, hint]]) => <ListField key={k} label={label} hint={hint} value={list(k)} onChange={(v) => set(k, v)} />)}
      <fieldset className="checks"><legend>일을 시작할 때마다 결재가 필요한 구성원</legend>{agents.map((a) => <label key={a.id}><input type="checkbox" checked={list("approve_steps").includes(a.id)} onChange={(e) => set("approve_steps", e.target.checked ? [...list("approve_steps"), a.id] : list("approve_steps").filter((x) => x !== a.id))} />{a.label}</label>)}</fieldset>
      {data.auth_mode === "password" && <Switch label="자기가 지시한 일은 스스로 결재할 수 없게 하기" checked={self} onChange={setSelf} />}</Part>
    <Part title="한도" lead="넘으면 업무를 멈추고 이유를 알려 줍니다."><div className="form">{Object.entries(NUMBERS).map(([k, [label, min, max, step]]) => <Field key={k} label={label}>{(id) => <input id={id} type="number" required min={min} max={max} step={step === 0.1 ? "any" : 1} value={String(p[k])} onChange={(e) => set(k, e.target.value === "" ? "" : Number(e.target.value))} />}</Field>)}
      <Field label="한 달 비용(달러, 0은 제한 없음)">{(id) => <input id={id} type="number" required min={0} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} />}</Field>
      <Field label="연달아 실패하면 자동 정지(번, 0은 안 함)" hint="한 시간 안에 이만큼 이어서 실패한 구성원을 멈춥니다">{(id) => <input id={id} type="number" required min={0} max={100} value={hold} onChange={(e) => setHold(e.target.value)} />}</Field></div></Part>
    <Part title="정보 보호" lead="구성원에게 보내는 글과 저장하는 기록에 적용됩니다."><Switch label="정보 보호 켜기" checked={!!p.guard_enabled} onChange={(v) => set("guard_enabled", v)} /><div className="form">
      <Field label="주민번호, 전화번호 같은 개인정보">{(id) => <select id={id} disabled={!p.guard_enabled} value={String(p.guard_pii)} onChange={(e) => set("guard_pii", e.target.value)}><option value="mask">가리고 보내기</option><option value="off">그대로 보내기</option></select>}</Field>
      <Field label="API 키, 비밀번호 같은 비밀값">{(id) => <select id={id} disabled={!p.guard_enabled} value={String(p.guard_secrets)} onChange={(e) => set("guard_secrets", e.target.value)}><option value="block">일을 멈추기</option><option value="mask">가리고 보내기</option><option value="off">그대로 보내기</option></select>}</Field></div></Part>
    <Part title="구독 프로그램" lead="Claude Code가 쓸 수 없는 동작입니다. Codex와 Antigravity는 각 프로그램의 자체 규칙을 따릅니다."><ListField label="막을 동작" hint="한 줄에 하나씩. Claude Code의 권한 규칙 형식입니다" value={list("cli_deny_tools")} onChange={(v) => set("cli_deny_tools", v)} /></Part>
    <div className="save-bar"><Button type="submit" variant="primary" busy={save.isPending}>규칙 저장</Button></div></form>;
}

function ListField({ label, hint, value, onChange }: { label: string; hint: string; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join("\n"));
  return <Field label={label} hint={hint}>{(id) => <textarea id={id} className="mono" rows={Math.min(8, Math.max(2, value.length + 1))} value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split("\n").map((l) => l.trim()).filter(Boolean)); }} />}</Field>;
}
