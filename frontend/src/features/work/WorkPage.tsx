import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, Trash2 } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../shared/api";
import { ago, dollars, firstLine } from "../../shared/format";
import { useAgentName, useRuns } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { Draft } from "../../shared/types";
import { HaltButton } from "../../app/Halt";
import { ask, Button, Empty, Loaded, Page, RunBadge, Segments, toast, toastError } from "../../shared/ui";
import { Schedules } from "./Schedules";

const FILTERS: [string, string][] = [["", "전체"], ["running,waiting_approval", "진행 중"], ["done", "완료"], ["failed,paused,interrupted,cancelled", "멈춘 것"], ["schedules", "반복"], ["drafts", "초안"]];
const STEP = 50;

export default function WorkPage() {
  const [params, setParams] = useSearchParams(), filter = params.get("show") ?? "", [text, setText] = useState(""), [limit, setLimit] = useState(STEP), search = useDeferredValue(text.trim()), can = useCan("operator");
  return <Page title="업무" lead="맡긴 일의 진행 상황과 결과를 모두 볼 수 있습니다." actions={can && <><HaltButton className="phone-only" /><Link className="button primary" to="/work/new"><Plus size={17} />새 업무</Link></>}>
    <div className="toolbar"><Segments label="상태" value={filter} options={FILTERS} onChange={(f) => { setParams(f ? { show: f } : {}, { replace: true }); setLimit(STEP); }} />
      {filter !== "drafts" && filter !== "schedules" && <label className="search"><Search size={16} aria-hidden /><input type="search" aria-label="업무 찾기" placeholder="내용으로 찾기" value={text} onChange={(e) => setText(e.target.value)} /></label>}</div>
    {filter === "drafts" ? <Drafts /> : filter === "schedules" ? <Schedules /> : <Runs status={filter} search={search} limit={limit} onMore={() => setLimit(Math.min(200, limit + STEP))} />}
  </Page>;
}

function Runs({ status, search, limit, onMore }: { status: string; search: string; limit: number; onMore: () => void }) {
  const query = useRuns(status, search, limit), name = useAgentName();
  return <Loaded query={query}>{(runs) => runs.length ? <>
    <div className="card list">{runs.map((r) => <Link key={r.id} to={`/work/${r.id}`} className="list-row work-row">
      <span className="grow"><b className="clip">{firstLine(r.goal, 120)}</b><small className="clip">{[ago(r.created_at), r.agents.slice(0, 3).map(name).join(", ") + (r.agents.length > 3 ? ` 외 ${r.agents.length - 3}명` : ""), r.steps_total > 0 && `${r.steps_done}/${r.steps_total}단계`, r.cost_usd && dollars(r.cost_usd)].filter(Boolean).join(" · ")}</small></span><RunBadge status={r.status} /></Link>)}</div>
    {runs.length === limit && (limit < 200 ? <Button onClick={onMore}>더 보기</Button> : <p className="muted">최근 200건까지 보여 줍니다. 더 오래된 업무는 내용으로 찾아 주세요.</p>)}</>
    : <Empty title={search ? "찾는 업무가 없습니다" : "업무가 없습니다"}>{search ? "다른 낱말로 찾아 보세요." : "새 업무를 만들면 여기에 쌓입니다."}</Empty>}</Loaded>;
}

function Drafts() {
  const query = useQuery({ queryKey: ["drafts"], queryFn: () => api.get<Draft[]>("/drafts") }), navigate = useNavigate(), client = useQueryClient(), can = useCan("operator");
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/drafts/${id}`), onSuccess: () => { client.invalidateQueries({ queryKey: ["drafts"] }); toast("초안을 지웠습니다"); }, onError: toastError });
  const confirm = async (d: Draft) => { if (await ask({ title: "초안을 지울까요?", text: `"${d.title}"\n지우면 되돌릴 수 없습니다.`, confirm: "지우기", danger: true })) remove.mutate(d.id); };
  return <Loaded query={query}>{(drafts) => drafts.length ? <div className="card list">{drafts.map((d) => <div key={d.id} className="list-row"><button type="button" className="plain-button grow" onClick={() => navigate(`/work/new?draft=${d.id}`)}><b className="clip">{d.title}</b><small>{ago(d.updated_at)} 저장</small></button>
    {can && <Button small variant="quiet" aria-label={`${d.title} 지우기`} icon={<Trash2 size={16} />} onClick={() => confirm(d)} />}</div>)}</div>
    : <Empty title="저장한 초안이 없습니다">캔버스에서 만든 작업 흐름을 저장해 두면 다시 꺼내 쓸 수 있습니다.</Empty>}</Loaded>;
}
