import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../shared/api";
import { useAgentKinds, useOffice } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { AgentKinds, AgentWithHealth } from "../../shared/types";
import { Badge, Button, Empty, Loaded, Page, Segments, toast, toastError } from "../../shared/ui";
import { Avatar } from "./Avatar";
import { AgentForm } from "./AgentForm";
import { OrgChart } from "./OrgChart";
import "./agents.css";

export default function AgentsPage() {
  const { id } = useParams(), navigate = useNavigate(), office = useOffice(), kinds = useAgentKinds(), can = useCan("admin"), [show, setShow] = useState<"all" | "online">("all");
  const [params] = useSearchParams(), view = params.get("view") === "list" ? "list" : "org", at = (path: string, extra = {}) => navigate(`${path}?${new URLSearchParams({ view, ...extra })}`);
  const close = () => at("/agents");
  return <Page title="구성원" lead="사무실에서 일하는 에이전트입니다. 이전 버전과 같은 명단을 쓰므로 여기서 고치면 양쪽에 반영됩니다."
    actions={can && <><a className="button" href="/api/export/agents" download><Download size={16} />대장 내려받기</a><Button variant="primary" icon={<Plus size={17} />} onClick={() => at("/agents/new")}>구성원 추가</Button></>}>
    <Loaded query={office}>{({ workers }) => <Loaded query={kinds}>{(k) => {
      const list = workers.filter((w) => show === "all" || (w.enabled && w.health.ok)), teams = [...new Set([...k.teams, ...list.map((w) => w.team)])];
      const editing = workers.find((w) => w.id === id);
      return <><Segments label="보는 방식" value={view} onChange={(v) => navigate(`/agents?view=${v}`)} options={[["org", "조직도"], ["list", "목록"]]} />
        {view === "org" ? <OrgChart agents={workers} kinds={k} canEdit={can} onOpen={(x) => at(`/agents/${x}`)} onHire={(job) => at("/agents/new", { job })} /> : <><Segments label="보기" value={show} onChange={setShow} options={[["all", `모두 ${workers.length}`], ["online", `연결됨 ${workers.filter((w) => w.enabled && w.health.ok).length}`]]} />
        {teams.map((t) => { const members = list.filter((w) => w.team === t); return members.length > 0 && <section key={t} className="stack"><h2>{t}</h2><div className="people">{members.map((w) => <PersonCard key={w.id} agent={w} kinds={k} onOpen={() => at(`/agents/${w.id}`)} />)}</div></section>; })}
        {!list.length && <Empty title="구성원이 없습니다">{show === "online" ? "연결된 구성원이 없습니다. 프로그램 로그인이나 로컬 모델 서버를 확인해 주세요." : "구성원을 추가하면 사무실에 자리가 생깁니다."}</Empty>}</>}
        {(id === "new" || editing) && <AgentForm key={id} agent={editing} job={params.get("job") ?? undefined} kinds={k} readOnly={!can} onClose={close} />}
        {id && id !== "new" && !editing && <p className="note">주소에 적힌 구성원을 찾을 수 없습니다.</p>}</>;
    }}</Loaded>}</Loaded></Page>;
}

function PersonCard({ agent, kinds, onOpen }: { agent: AgentWithHealth; kinds: AgentKinds; onOpen: () => void }) {
  const client = useQueryClient();
  const check = useMutation({ mutationFn: () => api.post<{ ok: boolean; detail: string }>(`/agents/${agent.id}/check`), onSuccess: (h) => { toast(h.ok ? `${agent.name}: 연결됨` : `${agent.name}: ${h.detail}`, h.ok ? "good" : "bad"); client.invalidateQueries({ queryKey: ["office"] }); }, onError: toastError });
  return <article className="card person"><button type="button" className="person-main" onClick={onOpen}><Avatar id={agent.id} look={agent.look} off={!agent.health.ok || !agent.enabled} />
    <span className="grow"><b className="clip">{agent.label}</b><small className="clip">{kinds.kinds[agent.kind]?.label ?? agent.kind}{agent.config.model ? ` · ${agent.config.model}` : ""}</small></span></button>
    <footer>{!agent.enabled ? <Badge tone="neutral">쉼(꺼 둠)</Badge> : agent.hold_reason ? <Badge tone="bad">자동 정지</Badge> : agent.health.ok ? <Badge tone="good">연결됨</Badge> : <Badge tone="neutral">연결 안 됨</Badge>}<small className="clip grow" title={agent.health.detail}>{agent.health.ok ? agent.owner && `책임자 ${agent.owner}` : agent.health.detail}</small>
      <Button small variant="quiet" aria-label={`${agent.name} 연결 다시 확인`} title="연결 다시 확인" busy={check.isPending} icon={<RefreshCw size={15} />} onClick={() => check.mutate()} /></footer></article>;
}
