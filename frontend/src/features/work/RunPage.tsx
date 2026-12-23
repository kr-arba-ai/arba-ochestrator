import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, Copy, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, query as params } from "../../shared/api";
import { ago, bytes, clockTime, count, dateTime, dollars, duration, firstLine } from "../../shared/format";
import { useAgentName, useAgents, useRun } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { CallDetail, FileText, OfficeEvent, RunDetail, RunFile } from "../../shared/types";
import { Badge, Button, Empty, Loaded, Loading, Modal, Page, RichText, RunBadge, Segments, TextArea } from "../../shared/ui";
import { ApprovalCard } from "../approvals/ApprovalCard";
import { canResume, isActive, newStep, useWorkActions } from "./actions";
import { Canvas } from "./Canvas";
import { ScheduleButton } from "./Schedules";
import { StepList } from "./StepList";
import { toolLabel } from "../office/sim/activity";
import "./work.css";

type Tab = "result" | "timeline" | "files" | "calls";

export default function RunPage() {
  const { id = "" } = useParams(), query = useRun(id);
  return <Loaded query={query}>{(run) => <Detail key={run.id} run={run} />}</Loaded>;
}

function Detail({ run }: { run: RunDetail }) {
  const [tab, setTab] = useState<Tab>("result"), [step, setStep] = useState<string | null>(null), can = useCan("operator"), { cancel, cancelling, resume } = useWorkActions(), navigate = useNavigate(), long = run.goal.trim() !== firstLine(run.goal, 90);
  const pick = (id: string | null) => { setStep(id); if (id) { setTab("result"); window.setTimeout(() => document.getElementById(`step-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 30); } };
  const steps = run.steps.map(({ id, agent, instruction, after, touches, readonly, approval, max_retries, verify }) => ({ id, agent, instruction, after, touches, readonly, approval, max_retries, verify }));
  const reuse = () => navigate("/work/new", { state: { goal: run.goal, steps } });
  return <Page title={firstLine(run.goal, 90)}
    lead={<><Link to="/work" className="back"><ArrowLeft size={15} />업무 목록</Link></>}
    actions={<><Link className="button" to={`/?run=${run.id}`}><Building2 size={16} />사무실에서 보기</Link>
      {can && run.steps.length > 0 && <Button icon={<Copy size={16} />} onClick={reuse}>다시 쓰기</Button>}
      {can && run.managed && run.steps.length > 0 && <ScheduleButton goal={run.goal} steps={steps} />}
      {can && canResume(run) && <Button variant="primary" icon={<RotateCcw size={16} />} busy={resume.isPending} onClick={() => resume.mutate(run.id)}>이어서 하기</Button>}
      {can && isActive(run) && run.managed && <Button variant="danger" busy={cancelling} onClick={() => cancel(run.id)}>중지</Button>}</>}>
    <div className="run-facts"><RunBadge status={run.status} /><span>{dateTime(run.created_at)}</span>{run.requested_by && <span>지시: {run.requested_by === "local" ? "이 PC 사용자" : run.requested_by}</span>}{run.steps_total > 0 && <span className="num">{run.steps_done}/{run.steps_total}단계</span>}{!!run.cost_usd && <span className="num">{dollars(run.cost_usd)}</span>}
      {run.continue_from && <Link to={`/work/${run.continue_from}`}>앞선 업무</Link>}{!run.managed && <Badge tone="neutral">이전 버전에서 실행</Badge>}</div>
    {long && <p className="goal-full">{run.goal}</p>}
    {run.error && <p className="note bad">{run.error}</p>}
    {run.approvals.filter((a) => a.status === "pending").map((a) => <ApprovalCard key={a.id} item={a} showTask={false} />)}
    {run.steps.length > 1 && <section className="card canvas view" aria-label="작업 흐름"><Canvas steps={run.steps} selected={step} onSelect={pick} /></section>}
    <Segments<Tab> label="보기" value={tab} onChange={setTab} options={[["result", "단계와 결과"], ["timeline", "기록"], ["files", "파일"], ["calls", `모델 호출 ${run.calls.length}`]]} />
    {tab === "result" && (run.steps.length ? <section className="card pad"><StepList steps={run.steps} selected={step ?? undefined} /></section> : <Empty title="남아 있는 단계 기록이 없습니다">이전 버전에서 기록이 지워졌거나 시작하기 전에 멈춘 업무입니다.</Empty>)}
    {tab === "timeline" && <Timeline id={run.id} live={isActive(run)} />}{tab === "files" && <Files id={run.id} live={isActive(run)} />}{tab === "calls" && <Calls run={run} />}
    {can && !isActive(run) && run.steps.length > 0 && <FollowUp run={run} />}
  </Page>;
}

/** 끝난 업무의 결과와 파일을 이어받아 한 가지를 더 시킨다. */
function FollowUp({ run }: { run: RunDetail }) {
  const agents = useAgents().filter((a) => a.enabled && a.health.ok), last = run.steps[run.steps.length - 1].agent;
  const [text, setText] = useState(""), [agent, setAgent] = useState(""), { start } = useWorkActions(), navigate = useNavigate(), who = agent || (agents.some((a) => a.id === last) ? last : agents[0]?.id ?? "");
  return <form className="card pad stack" onSubmit={(e) => { e.preventDefault(); start.mutate({ goal: text, steps: [newStep(who, text, 1)], continue_from: run.id }, { onSuccess: (r) => navigate(`/work/${r.id}`) }); }}>
    <h2>이어서 시키기</h2><TextArea aria-label="이어서 할 일" minRows={2} placeholder="이 업무의 결과와 파일을 이어받아 더 할 일을 적어 주세요" value={text} onValue={setText} />
    <div className="row"><select aria-label="맡을 사람" value={who} onChange={(e) => setAgent(e.target.value)}>{agents.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}{!agents.length && <option value="">연결된 구성원이 없습니다</option>}</select>
      <Button type="submit" variant="primary" busy={start.isPending} disabled={!text.trim() || !who}>시작</Button></div></form>;
}

/** 이벤트를 사람이 읽는 한 줄로. 보여 줄 것이 없는 이벤트는 null. */
function describe(e: OfficeEvent, name: (id: string) => string): [string, string?] | null {
  const d = e.data;
  switch (e.kind) {
    case "run": return [d.status === "resumed" ? "업무를 이어서 시작" : "업무 시작"];
    case "handoff": return d.to ? [`${name(d.to)}에게 맡김${d.attempt > 1 ? ` (${d.attempt}번째 시도)` : ""}`, d.instruction] : null;
    case "tool": return [toolLabel(d.name ?? "").replace(/(읽|찾|쓰|고치|살펴보)는 중$/, "$1기").replace(/ 중$/, ""), typeof d.input === "string" ? d.input : d.input ? JSON.stringify(d.input) : undefined];
    case "message": return ["답변", d.text];
    case "rag": return ["참고 자료를 찾음", d.text ?? (d.hits ?? []).map((h: { title?: string } | string) => (typeof h === "string" ? h : h.title)).join(", ")];
    case "queued": return ["앞의 일이 끝나기를 기다림"];
    case "approval": return ["결재 요청", d.tool ?? d.instruction];
    case "approval_result": return [d.expired ? "결재 시간이 지남" : d.approved ? "승인됨" : "반려됨", [d.by, d.comment].filter(Boolean).join(": ")];
    case "verify": return [d.passed ? "통과 확인 성공" : "통과 확인 실패", d.output];
    case "warning": return ["알림", d.text];
    case "guard": return ["개인정보나 비밀값을 가림", "에이전트는 원래 값을 볼 수 없습니다"];
    case "tool_denied": return ["도구 사용이 막힘", [d.name, d.why].filter(Boolean).join(": ")];
    case "step": return [d.state === "done" ? "단계 완료" : "단계 실패", d.error];
    case "status": return d.state === "error" ? ["오류", d.message] : null;
    case "done": return [d.status === "done" ? "업무 완료" : "업무 멈춤", d.error];
    default: return null;
  }
}

function Timeline({ id, live }: { id: string; live: boolean }) {
  const query = useQuery({ queryKey: ["run", id, "events"], queryFn: () => api.get<OfficeEvent[]>(`/runs/${id}/events`), refetchInterval: live ? 5000 : false }), name = useAgentName();
  return <Loaded query={query}>{(events) => {
    const rows = events.flatMap((e) => { const line = describe(e, name); return line ? [{ e, line }] : []; });
    return rows.length ? <ol className="card pad timeline">{rows.map(({ e, line: [title, detail] }) => <li key={e.id}><time className="num" dateTime={e.ts}>{clockTime(e.ts)}</time><div className="grow"><span><b>{name(e.agent)}</b> {title}</span>{detail && <p>{detail.length > 500 ? `${detail.slice(0, 500)}…` : detail}</p>}</div></li>)}</ol> : <Empty title="남아 있는 기록이 없습니다" />;
  }}</Loaded>;
}

function Files({ id, live }: { id: string; live: boolean }) {
  const query = useQuery({ queryKey: ["run", id, "files"], queryFn: () => api.get<RunFile[]>(`/runs/${id}/files`), refetchInterval: live ? 5000 : false }), [open, setOpen] = useState<string | null>(null), [system, setSystem] = useState(false);
  return <Loaded query={query}>{(files) => {
    const shown = files.filter((f) => system || !f.system), hidden = files.length - files.filter((f) => !f.system).length;
    return <>{shown.length ? <div className="card list">{shown.map((f) => <button type="button" key={f.path} className="list-row" onClick={() => setOpen(f.path)}><span className="grow mono clip">{f.path}</span><small className="num">{bytes(f.size)}</small><small>{ago(new Date(f.modified * 1000).toISOString())}</small></button>)}</div>
      : <Empty title="만들어진 파일이 없습니다" />}
      {hidden > 0 && <Button small variant="quiet" className="fit" onClick={() => setSystem(!system)}>{system ? "참고 자료 숨기기" : `함께 넣어 준 참고 자료 ${hidden}개 보기`}</Button>}
      {open && <FileView id={id} path={open} onClose={() => setOpen(null)} />}</>;
  }}</Loaded>;
}

function FileView({ id, path, onClose }: { id: string; path: string; onClose: () => void }) {
  const query = useQuery({ queryKey: ["run", id, "file", path], queryFn: () => api.get<FileText>(`/runs/${id}/file${params({ path })}`) });
  return <Modal wide title={path} onClose={onClose}><Loaded query={query}>{(f) => f.binary ? <Empty title="글로 볼 수 없는 파일입니다">작업 폴더에서 직접 열어 주세요.</Empty>
    : <>{f.truncated && <p className="note">파일이 커서 앞부분만 보여 줍니다.</p>}{/\.md$/i.test(path) ? <RichText text={f.text} /> : <pre className="code" tabIndex={0}>{f.text}</pre>}</>}</Loaded></Modal>;
}

function Calls({ run }: { run: RunDetail }) {
  const name = useAgentName(), [open, setOpen] = useState<number | null>(null);
  if (!run.calls.length) return <Empty title="모델을 부른 기록이 없습니다" />;
  return <><div className="card table-card"><table><thead><tr><th>구성원</th><th>모델</th><th className="num">걸린 시간</th><th className="num">입력 토큰</th><th className="num">출력 토큰</th><th className="num">비용</th><th>결과</th><th /></tr></thead><tbody>
    {run.calls.map((c) => <tr key={c.id}><td>{name(c.worker_id)}</td><td>{c.model || "기본"}</td><td className="num">{duration(c.duration_ms)}</td><td className="num">{c.tokens_in == null ? "" : count(c.tokens_in)}</td><td className="num">{c.tokens_out == null ? "" : count(c.tokens_out)}</td><td className="num">{dollars(c.cost_usd)}</td><td>{c.ok ? "성공" : "실패"}</td><td><Button small onClick={() => setOpen(c.id)}>내용</Button></td></tr>)}</tbody></table></div>
    {open !== null && <CallView run={run.id} id={open} onClose={() => setOpen(null)} />}</>;
}

function CallView({ run, id, onClose }: { run: string; id: number; onClose: () => void }) {
  const query = useQuery({ queryKey: ["run", run, "call", id], queryFn: () => api.get<CallDetail>(`/runs/${run}/calls/${id}`) });
  return <Modal wide title="모델에 보낸 글과 받은 답" onClose={onClose}>{query.data ? <div className="stack"><h3>보낸 글</h3><pre className="code" tabIndex={0}>{query.data.prompt}</pre><h3>받은 답</h3>{query.data.answer ? <RichText text={query.data.answer} /> : <p className="muted">{query.data.error || "답이 없습니다"}</p>}</div> : <Loading />}</Modal>;
}
