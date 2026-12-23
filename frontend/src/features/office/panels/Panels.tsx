import { ArrowLeft, Play, RotateCcw, Square, X } from "lucide-react";
import { ReactNode, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api";
import { ago, dollars, duration, firstLine } from "../../../shared/format";
import { useAgentName, useApprovals, useRun, useRuns } from "../../../shared/queries";
import { useCan } from "../../../shared/session";
import { AgentDetail, AgentWithHealth, RunSummary, StepSpec } from "../../../shared/types";
import { Badge, Button, Empty, Loaded, RunBadge, toastError } from "../../../shared/ui";
import { ApprovalCard } from "../../approvals/ApprovalCard";
import { canResume, isActive, Plan, useWorkActions } from "../../work/actions";
import { PlanReview } from "../../work/PlanReview";
import { StepList } from "../../work/StepList";
import { startReplay, stopReplay, useReplay } from "../replay";
import { MODE } from "../modes";
import { AgentWork } from "../sim/types";

export function Panel({ title, sub, onBack, onClose, footer, children }: { title: string; sub?: ReactNode; onBack?: () => void; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  return <aside className="panel" aria-label={title}>
    <header>{onBack && <Button small variant="quiet" aria-label="뒤로" icon={<ArrowLeft size={18} />} onClick={onBack} />}<div className="grow"><h2>{title}</h2>{sub}</div><Button small variant="quiet" aria-label="패널 닫기" icon={<X size={18} />} onClick={onClose} /></header>
    <div className="panel-body">{children}</div>{footer && <footer>{footer}</footer>}</aside>;
}

export const RunRow = ({ run, onOpen }: { run: RunSummary; onOpen: () => void }) => <button type="button" className="list-row" onClick={onOpen}>
  <span className="grow"><b className="clip" style={{ display: "block" }}>{firstLine(run.goal)}</b><small>{ago(run.created_at)}{run.steps_total > 0 && ` · ${run.steps_done}/${run.steps_total}단계`}</small></span><RunBadge status={run.status} /></button>;

/** 기본 패널: 결재 대기, 진행 중, 최근 업무. */
export function TasksPanel({ onRun, onClose }: { onRun: (id: string) => void; onClose: () => void }) {
  const runs = useRuns("", "", 20), waiting = useApprovals("pending").data ?? [];
  return <Panel title="업무" onClose={onClose} footer={<Link className="button small" to="/work">전체 업무 보기</Link>}>
    {waiting.length > 0 && <section className="panel-part"><h3>결재를 기다리는 일</h3>{waiting.slice(0, 3).map((a) => <ApprovalCard key={a.id} item={a} />)}{waiting.length > 3 && <Link to="/approvals">나머지 {waiting.length - 3}건 보기</Link>}</section>}
    <Loaded query={runs}>{(list) => {
      const active = list.filter(isActive), past = list.filter((r) => !isActive(r));
      return <>{active.length > 0 && <section><h3 className="panel-label">진행 중</h3><div className="list">{active.map((r) => <RunRow key={r.id} run={r} onOpen={() => onRun(r.id)} />)}</div></section>}
        {past.length > 0 && <section><h3 className="panel-label">지난 업무</h3><div className="list">{past.map((r) => <RunRow key={r.id} run={r} onOpen={() => onRun(r.id)} />)}</div></section>}
        {!list.length && <Empty title="아직 업무가 없습니다">아래 입력칸에 맡길 일을 적으면 사무실 사람들이 움직이기 시작합니다.</Empty>}</>;
    }}</Loaded></Panel>;
}

/** 업무 하나의 진행과 결과. 서버에 저장된 값을 보여 주므로 새로고침해도 그대로다. */
export function RunPanel({ id, onBack, onClose }: { id: string; onBack: () => void; onClose: () => void }) {
  const query = useRun(id), { cancel, cancelling, resume } = useWorkActions(), can = useCan("operator"), replaying = useReplay((s) => s.replay?.runId === id);
  const run = query.data;
  return <Panel title={run ? firstLine(run.goal, 60) : "업무"} onBack={onBack} onClose={onClose}
    sub={run && <span className="row" style={{ flexWrap: "wrap", marginTop: 4 }}><RunBadge status={run.status} /><small>{ago(run.created_at)}{run.cost_usd ? ` · ${dollars(run.cost_usd)}` : ""}</small></span>}
    footer={run && <><Link className="button small" to={`/work/${id}`}>자세히</Link>
      {!isActive(run) && <Button small icon={replaying ? <Square size={15} /> : <Play size={15} />} onClick={() => (replaying ? stopReplay() : startReplay(id, run.goal).catch(toastError))}>{replaying ? "다시보기 끝내기" : "다시보기"}</Button>}
      {can && canResume(run) && <Button small icon={<RotateCcw size={15} />} busy={resume.isPending} onClick={() => resume.mutate(id)}>이어서 하기</Button>}
      {can && isActive(run) && run.managed && <Button small variant="danger" busy={cancelling} onClick={() => cancel(id)}>중지</Button>}</>}>
    <Loaded query={query}>{(r) => <div className="panel-part">
      {r.goal.trim() !== firstLine(r.goal, 60) && <p className="goal">{r.goal}</p>}
      {r.error && <p className="note bad">{r.error}</p>}
      {r.approvals.filter((a) => a.status === "pending").map((a) => <ApprovalCard key={a.id} item={a} showTask={false} />)}
      {r.steps.length ? <StepList steps={r.steps} /> : <Empty title="남아 있는 단계 기록이 없습니다" />}</div>}</Loaded></Panel>;
}

export function AgentPanel({ agent, work, resting, onAssign, onRun, onBack, onClose }: { agent: AgentWithHealth; work: AgentWork; resting: string; onAssign: () => void; onRun: (id: string) => void; onBack: () => void; onClose: () => void }) {
  const detail = useQuery({ queryKey: ["agent", agent.id], queryFn: () => api.get<AgentDetail>(`/agents/${agent.id}`) }), can = useCan("operator");
  const [label, tone] = MODE[work.mode];
  return <Panel title={agent.label} onBack={onBack} onClose={onClose} sub={<small>{agent.team}</small>}
    footer={<>{can && agent.health.ok && agent.enabled && <Button small variant="primary" onClick={onAssign}>일 맡기기</Button>}<Link className="button small" to={`/agents/${agent.id}`}>설정 보기</Link></>}>
    <div className="panel-part">
      <div className="row" style={{ flexWrap: "wrap" }}>{agent.health.ok ? <Badge tone={tone}>{work.mode === "free" ? resting : label}</Badge> : <Badge tone="neutral">연결 안 됨</Badge>}<small>{agent.health.detail}</small></div>
      {work.mode !== "free" && work.instruction && <div><h3>지금 맡은 일</h3><p className="goal">{work.instruction}</p>{work.taskId && <Button small variant="quiet" onClick={() => onRun(work.taskId)}>업무 보기</Button>}</div>}
      {agent.role && <details><summary>역할</summary><p className="goal">{agent.role}</p></details>}
      <Loaded query={detail}>{(d) => <>
        {d.stats && <dl className="facts"><div><dt>최근 30일</dt><dd className="num">{d.stats.calls}회</dd></div><div><dt>성공</dt><dd className="num">{Math.round((d.stats.ok / d.stats.calls) * 100)}%</dd></div><div><dt>보통 걸린 시간</dt><dd className="num">{duration(d.stats.median_ms)}</dd></div></dl>}
        <div><h3>최근에 한 일</h3>{d.recent.length ? <ul className="recent">{d.recent.slice(0, 6).map((c) => <li key={c.id}><button type="button" onClick={() => onRun(c.task_id)}><span className="clip">{firstLine(c.goal ?? "지워진 업무")}</span><small>{c.ok ? "" : "실패 · "}{ago(c.ts)}</small></button></li>)}</ul> : <p className="muted">아직 없습니다.</p>}</div></>}</Loaded>
    </div></Panel>;
}

/** 감독이 낸 계획. 확인하고 고친 뒤에 시작한다. */
export function PlanPanel({ goal, plan, onStarted, onClose }: { goal: string; plan: Plan; onStarted: (id: string) => void; onClose: () => void }) {
  const [steps, setSteps] = useState<StepSpec[]>(plan.steps), { start } = useWorkActions(), navigate = useNavigate(), name = useAgentName();
  const go = () => start.mutate({ goal, steps }, { onSuccess: (r) => onStarted(r.id) });
  return <Panel title="이렇게 진행할까요?" sub={<small>{name(plan.by)}에게 받은 계획입니다</small>} onClose={onClose}
    footer={<><Button variant="primary" small busy={start.isPending} disabled={steps.some((s) => !s.agent || !s.instruction.trim())} onClick={go}>시작</Button><Button small onClick={() => navigate("/work/new", { state: { goal, steps } })}>캔버스에서 고치기</Button></>}>
    <div className="panel-part"><p className="goal">{goal}</p><PlanReview steps={steps} onChange={setSteps} /></div></Panel>;
}
