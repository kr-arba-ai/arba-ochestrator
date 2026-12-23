import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../shared/api";
import { dateTime, firstLine } from "../../shared/format";
import { useAgentName } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { Schedule, StepSpec } from "../../shared/types";
import { ask, Button, Empty, Field, Loaded, Modal, Switch, toast, toastError } from "../../shared/ui";
import "./work.css";
import { DAYS, daysText, nextRun } from "./schedule";

/** 정해 둔 요일과 시각에 저절로 시작하는 업무 목록. */
export function Schedules() {
  const query = useQuery({ queryKey: ["schedules"], queryFn: () => api.get<Schedule[]>("/schedules"), refetchInterval: 60_000 }), client = useQueryClient(), name = useAgentName(), can = useCan("operator");
  const refresh = () => client.invalidateQueries({ queryKey: ["schedules"] });
  const turn = useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.put(`/schedules/${id}/enabled`, { enabled }), onSuccess: refresh, onError: toastError });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/schedules/${id}`), onSuccess: () => { toast("반복 업무를 지웠습니다"); refresh(); }, onError: toastError });
  const confirm = async (s: Schedule) => { if (await ask({ title: "반복 업무를 지울까요?", text: `"${s.name}"\n앞으로 시작되지 않습니다. 지금까지 한 업무 기록은 남습니다.`, confirm: "지우기", danger: true })) remove.mutate(s.id); };
  return <Loaded query={query}>{(list) => list.length ? <><div className="card list">{list.map((s) => { const next = nextRun(s); return <div key={s.id} className="list-row schedule">
    <div className="grow"><b>{s.name}</b><small>{daysText(s.days)} {s.at_time} · {[...new Set(s.steps.map((x) => name(x.agent)))].join(", ")}</small>
      <small>{next ? `다음: ${dateTime(next.toISOString())}` : "꺼 두었습니다"}{s.last_task_id && <> · <Link to={`/work/${s.last_task_id}`}>지난 결과</Link></>}</small>
      {s.last_error && <small className="field-error">지난번에 시작하지 못했습니다: {s.last_error}</small>}</div>
    <Switch label={<span className="sr-only">{s.name} 켜기</span>} checked={s.enabled} disabled={!can || turn.isPending} onChange={(enabled) => turn.mutate({ id: s.id, enabled })} />
    {can && <Button small variant="quiet" aria-label={`${s.name} 지우기`} icon={<Trash2 size={16} />} onClick={() => confirm(s)} />}</div>; })}</div>
    <p className="hint">서버가 켜져 있을 때만 시작합니다. 예정 시각에서 30분이 넘게 지나 켜지면 그날은 건너뜁니다.</p></>
    : <div className="card"><Empty title="반복 업무가 없습니다">새 업무나 지난 업무에서 '반복 예약'을 누르면 정한 요일과 시각에 저절로 시작합니다.</Empty></div>}</Loaded>;
}

export function ScheduleButton({ goal, steps, disabled }: { goal: string; steps: StepSpec[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <><Button icon={<CalendarClock size={16} />} disabled={disabled} onClick={() => setOpen(true)}>반복 예약</Button>{open && <ScheduleDialog goal={goal} steps={steps} onClose={() => setOpen(false)} />}</>;
}

function ScheduleDialog({ goal, steps, onClose }: { goal: string; steps: StepSpec[]; onClose: () => void }) {
  const [name, setName] = useState(firstLine(goal, 60)), [days, setDays] = useState([0, 1, 2, 3, 4]), [time, setTime] = useState("09:00"), client = useQueryClient(), navigate = useNavigate();
  const save = useMutation({ mutationFn: () => api.post<Schedule>("/schedules", { name, goal, steps, days, at_time: time }), onSuccess: () => { toast("반복 업무를 예약했습니다"); client.invalidateQueries({ queryKey: ["schedules"] }); navigate("/work?show=schedules"); }, onError: toastError });
  const next = nextRun({ days, at_time: time, enabled: true, last_date: null });
  return <Modal title="반복 예약" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" type="submit" form="schedule-form" busy={save.isPending} disabled={!days.length || !name.trim() || !time}>예약</Button></>}>
    <form id="schedule-form" className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <Field label="이름">{(id) => <input id={id} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <fieldset className="days"><legend>요일</legend>{DAYS.map((d, i) => <button key={d} type="button" aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</button>)}</fieldset>
      <Field label="시각">{(id) => <input id={id} type="time" required value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
      <p className="note info">{next ? `첫 시작은 ${dateTime(next.toISOString())}입니다. ` : "요일을 하나 이상 골라 주세요. "}보고 있지 않아도 시작하며, 그때마다 구독 한도나 비용을 씁니다. 결재가 필요한 단계는 결재함에서 기다립니다.</p></form></Modal>;
}
