import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { DragEvent, useState } from "react";
import { api } from "../../shared/api";
import { useLive } from "../../shared/live";
import { AgentKinds, AgentWithHealth } from "../../shared/types";
import { Badge, Button, Loaded, Modal, toast, toastError } from "../../shared/ui";
import { MODE } from "../office/modes";
import { Avatar } from "./Avatar";
import { buildOrg, HEAD_TEAM, leadCandidates, offReason, Position, Team, usable } from "./org";
import "./org.css";

interface Props { agents: AgentWithHealth[]; kinds: AgentKinds; canEdit: boolean; onOpen: (id: string) => void; onHire: (job: string) => void }

/** 감독 아래에 팀, 팀 안에 직무, 직무마다 맡은 사람. */
export function OrgChart({ agents, kinds, canEdit, onOpen, onHire }: Props) {
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => api.get<{ planner: string }>("/admin/rules") }), client = useQueryClient();
  const [choosing, setChoosing] = useState(false), [dragging, setDragging] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: ({ id, team }: { id: string; team: string }) => api.put(`/agents/${id}/team`, { team }),
    onSuccess: (_, { id, team }) => { toast(`${agents.find((a) => a.id === id)?.label ?? id}: ${team}(으)로 옮겼습니다`); client.invalidateQueries({ queryKey: ["office"] }); }, onError: toastError,
  });
  const drop = (team: string) => { const a = agents.find((x) => x.id === dragging); setDragging(null); if (a && a.team !== team) move.mutate({ id: a.id, team }); };
  const person = (a: AgentWithHealth, isLead = false) => <Member key={a.id} agent={a} kinds={kinds} isLead={isLead} onOpen={() => onOpen(a.id)} onDrag={canEdit ? setDragging : undefined} />;

  return <Loaded query={rules}>{({ planner }) => {
    const { lead, standby, teams } = buildOrg(agents, kinds, planner), better = leadCandidates(agents)[0];
    return <div className="org">
      <DropZone className="card org-head" active={!!dragging} onDrop={() => drop(HEAD_TEAM)} label="총괄">
        <header><div><h2>감독</h2><small>{kinds.team_notes[HEAD_TEAM]}</small></div>{canEdit && <Button small onClick={() => setChoosing(true)}>감독 바꾸기</Button>}</header>
        {lead ? person(lead) : <p className="note bad">감독이 정해져 있지 않습니다.</p>}
        {(!lead || !usable(lead)) && better && usable(better) && <p className="note">지금 감독에 연결할 수 없어 업무를 나눌 수 없습니다. {better.label}은(는) 바로 맡을 수 있습니다.</p>}
        {standby.length > 0 && <div className="org-job"><h4>총괄 소속</h4>{standby.map((a) => person(a))}</div>}
      </DropZone>
      <div className="org-teams">{teams.map((t) => <DropZone key={t.name} className="card org-team" active={!!dragging} onDrop={() => drop(t.name)} label={t.name}>
        <TeamHead team={t} />
        {t.positions.map((p) => <Job key={p.id} position={p} onHire={canEdit ? () => onHire(p.id) : undefined}>{p.members.map((a) => person(a, a.id === planner))}</Job>)}
      </DropZone>)}</div>
      {canEdit && <p className="hint org-tip">구성원을 끌어서 다른 팀에 놓으면 소속이 바뀝니다. 휴대폰에서는 구성원을 눌러 팀을 고르세요.</p>}
      {choosing && <LeadPicker agents={agents} kinds={kinds} current={planner} onClose={() => setChoosing(false)} />}
    </div>;
  }}</Loaded>;
}

const TeamHead = ({ team }: { team: Team }) => <header><div><h3>{team.name}</h3><small>{team.note}</small></div>
  {team.size > 0 && <small className="org-count num" title="연결된 사람 / 전체">{team.online}/{team.size}명 연결</small>}</header>;

function Job({ position: p, onHire, children }: { position: Position; onHire?: () => void; children: React.ReactNode }) {
  return <div className="org-job"><h4>{p.name} <small>{p.does}</small></h4>
    {p.members.length ? children : onHire ? <button type="button" className="org-vacant" onClick={onHire}><Plus size={16} aria-hidden />빈 자리 채우기<span className="sr-only">: {p.name}</span></button> : <p className="org-vacant">빈 자리</p>}</div>;
}

function Member({ agent: a, kinds, isLead, onOpen, onDrag }: { agent: AgentWithHealth; kinds: AgentKinds; isLead: boolean; onOpen: () => void; onDrag?: (id: string | null) => void }) {
  const mode = useLive((s) => s.activity.agents[a.id]?.mode ?? "free"), ok = usable(a), [text, tone] = MODE[mode];
  const start = (e: DragEvent) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", a.id); onDrag?.(a.id); };
  return <button type="button" className="org-member" draggable={!!onDrag} onDragStart={start} onDragEnd={() => onDrag?.(null)} onClick={onOpen} title={ok ? undefined : a.health.detail}>
    <Avatar id={a.id} look={a.look} off={!ok} size={36} />
    <span className="grow"><b>{a.label}{isLead && <em>감독 겸임</em>}</b><small className="clip">{kinds.kinds[a.kind]?.label ?? a.kind}{a.config.model ? ` · ${a.config.model}` : ""}</small></span>
    {ok ? <Badge tone={mode === "free" ? "good" : tone}>{mode === "free" ? "대기 중" : text}</Badge> : <Badge tone="neutral">{offReason(a)}</Badge>}</button>;
}

function DropZone({ active, onDrop, className, label, children }: { active: boolean; onDrop: () => void; className: string; label: string; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return <section aria-label={label} className={`${className} ${active ? "droppable" : ""} ${active && over ? "over" : ""}`}
    onDragOver={(e) => { if (active) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
    onDrop={(e) => { e.preventDefault(); setOver(false); onDrop(); }}>{children}</section>;
}

/** 감독은 이전 버전과 함께 쓰는 설정이라, 고르기 전에 그 사실과 내용이 어디로 가는지 알려 준다. */
function LeadPicker({ agents, kinds, current, onClose }: { agents: AgentWithHealth[]; kinds: AgentKinds; current: string; onClose: () => void }) {
  const client = useQueryClient(), list = leadCandidates(agents), [chosen, setChosen] = useState(current);
  const save = useMutation({ mutationFn: () => api.put("/admin/rules", { planner: chosen }), onSuccess: () => { toast("감독을 바꿨습니다"); client.invalidateQueries({ queryKey: ["rules"] }); onClose(); }, onError: toastError });
  return <Modal title="감독 바꾸기" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={save.isPending} disabled={chosen === current} onClick={() => save.mutate()}>바꾸기</Button></>}>
    <div className="stack"><p className="hint">감독에게 업무 내용이 전달되고, 감독이 단계와 담당을 정합니다. 이전 버전에도 함께 적용됩니다.</p>
      <fieldset className="org-pick"><legend className="sr-only">감독을 맡을 구성원</legend>{list.map((a) => <label key={a.id} className={usable(a) ? "" : "off"}><input type="radio" name="lead" checked={chosen === a.id} onChange={() => setChosen(a.id)} />
        <Avatar id={a.id} look={a.look} off={!usable(a)} size={32} /><span className="grow"><b>{a.label}</b><small>{kinds.kinds[a.kind]?.label ?? a.kind}{a.job === "supervisor" ? " · 감독 역할 있음" : ""}</small></span>{!usable(a) && <small>{offReason(a)}</small>}</label>)}</fieldset></div></Modal>;
}
