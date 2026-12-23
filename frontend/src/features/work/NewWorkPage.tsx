import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Save, Sparkles, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../shared/api";
import { firstLine } from "../../shared/format";
import { useAgents } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { Draft, StepSpec } from "../../shared/types";
import { ask, Button, Empty, Field, Loaded, Page, TextArea, toast, toastError } from "../../shared/ui";
import { newStep, useWorkActions } from "./actions";
import { Canvas } from "./Canvas";
import { makesCycle, Places, planProblem } from "./graph";
import { ScheduleButton } from "./Schedules";
import { StepEditor } from "./StepEditor";
import "./work.css";

interface Start { goal: string; steps: StepSpec[]; layout?: Places }

export default function NewWorkPage() {
  const id = useSearchParams()[0].get("draft"), given = useLocation().state as Start | null, can = useCan("operator");
  const draft = useQuery({ queryKey: ["drafts", id], queryFn: () => api.get<Draft>(`/drafts/${id}`), enabled: !!id, staleTime: Infinity, gcTime: 0 });
  if (!can) return <Empty title="업무를 맡길 권한이 없습니다">관리자에게 권한을 요청해 주세요.</Empty>;
  if (id) return <Loaded query={draft}>{(d) => <Editor key={d.id} draftId={d.id} start={{ goal: d.goal, steps: d.steps, layout: d.layout }} />}</Loaded>;
  return <Editor start={given ?? { goal: "", steps: [] }} />;
}

/** 목표를 적고, 단계를 캔버스에서 잇고, 시작하거나 초안으로 저장한다. */
function Editor({ start: first, draftId }: { start: Start; draftId?: string }) {
  const [goal, setGoal] = useState(first.goal), [steps, setSteps] = useState<StepSpec[]>(first.steps), [places, setPlaces] = useState<Places>(first.layout ?? {}), [selected, setSelected] = useState<string | null>(first.steps[0]?.id ?? null);
  const agents = useAgents(), navigate = useNavigate(), client = useQueryClient(), { start, propose, requestPlan } = useWorkActions();
  const [saved, setSaved] = useState(JSON.stringify([first.goal, first.steps]));
  const known = useMemo(() => new Set(agents.filter((a) => a.enabled).map((a) => a.id)), [agents]), connected = useMemo(() => new Set(agents.filter((a) => a.enabled && a.health.ok).map((a) => a.id)), [agents]);
  const problem = planProblem(goal, steps, connected, known), step = steps.find((s) => s.id === selected), dirty = JSON.stringify([goal, steps]) !== saved;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = (id: string, patch: Partial<StepSpec>) => setSteps((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const connect = (from: string, to: string) => {
    if (makesCycle(steps, from, to)) return toast("이렇게 이으면 순서가 빙글 돌아서 시작할 수 없습니다", "bad");
    setSteps((all) => all.map((s) => (s.id === to && !s.after.includes(from) ? { ...s, after: [...s.after, from] } : s)));
  };
  const disconnect = (from: string, to: string) => setSteps((all) => all.map((s) => (s.id === to ? { ...s, after: s.after.filter((a) => a !== from) } : s)));
  const remove = (ids: string[]) => { setSteps((all) => all.filter((s) => !ids.includes(s.id)).map((s) => ({ ...s, after: s.after.filter((a) => !ids.includes(a)) }))); if (selected && ids.includes(selected)) setSelected(null); };
  const add = () => {
    let n = steps.length + 1; while (steps.some((s) => s.id === `s${n}`)) n++;
    const before = step ?? steps[steps.length - 1];
    setSteps([...steps, newStep([...connected][0] ?? [...known][0] ?? "", "", n, before ? [before.id] : [])]); setPlaces({}); setSelected(`s${n}`);
  };
  const plan = async () => {
    if (steps.length && !(await ask({ title: "계획을 새로 받을까요?", text: "지금 캔버스에 있는 단계가 새 계획으로 바뀝니다.", confirm: "새로 받기" }))) return;
    const p = await requestPlan(goal).catch(() => null);   // 오류 알림은 useWorkActions 가 띄운다
    if (p) { setSteps(p.steps); setPlaces({}); setSelected(p.steps[0]?.id ?? null); }
  };
  const save = useMutation({
    mutationFn: () => { const body = { title: firstLine(goal, 80) || "제목 없는 초안", goal, steps, layout: places }; return draftId ? api.put<{ id: string }>(`/drafts/${draftId}`, body) : api.post<{ id: string }>("/drafts", body); },
    onSuccess: ({ id }) => { setSaved(JSON.stringify([goal, steps])); toast("초안을 저장했습니다"); client.invalidateQueries({ queryKey: ["drafts"], exact: true }); if (!draftId) navigate(`/work/new?draft=${id}`, { replace: true }); }, onError: toastError,
  });
  const run = () => start.mutate({ goal, steps }, { onSuccess: ({ id }) => { setSaved(JSON.stringify([goal, steps])); navigate(`/?run=${id}`); } });

  return <Page title={draftId ? "초안 고치기" : "새 업무"} lead={<Link to="/work" className="back"><ArrowLeft size={15} />업무 목록</Link>}
    actions={<><Button icon={<Save size={16} />} busy={save.isPending} disabled={!goal.trim() && !steps.length} onClick={() => save.mutate()}>초안 저장</Button><ScheduleButton goal={goal} steps={steps} disabled={!!planProblem(goal, steps, known, known)} /><Button variant="primary" busy={start.isPending} disabled={!!problem} onClick={run}>시작</Button></>}>
    <Field label="목표" hint="모든 단계의 담당이 함께 읽습니다.">{(id) => <TextArea id={id} minRows={2} placeholder="무엇을 끝내고 싶은지 적어 주세요" value={goal} onValue={setGoal} />}</Field>
    <div className="toolbar"><div className="actions"><Button icon={<Sparkles size={16} />} busy={propose.isPending} disabled={!goal.trim()} onClick={plan}>감독에게 계획 받기</Button><Button icon={<Plus size={16} />} onClick={add}>단계 추가</Button>{steps.length > 1 && <Button variant="quiet" icon={<WandSparkles size={16} />} onClick={() => setPlaces({})}>가지런히</Button>}</div>
      <small role="status">{propose.isPending ? "감독이 계획을 세우고 있습니다" : problem}</small></div>
    {steps.length ? <div className="editor"><section className="card canvas" aria-label="작업 흐름"><Canvas steps={steps} places={places} selected={selected} onSelect={setSelected}
      edit={{ onPlace: (id, at) => setPlaces((p) => ({ ...p, [id]: at })), onConnect: connect, onDisconnect: disconnect, onRemove: remove }} /></section>
      <aside className="card pad">{step ? <StepEditor key={step.id} step={step} steps={steps} onChange={(p) => edit(step.id, p)} onRemove={() => remove([step.id])} onAfter={(from, on) => (on ? connect(from, step.id) : disconnect(from, step.id))} /> : <Empty title="단계를 골라 주세요">카드를 누르면 담당과 할 일을 고칠 수 있습니다. 카드 오른쪽 점을 끌어 다른 카드에 놓으면 순서가 이어집니다.</Empty>}</aside></div>
      : <div className="card"><Empty title="아직 단계가 없습니다">목표를 적고 감독에게 계획을 받거나, 단계를 직접 추가해 주세요.</Empty></div>}
  </Page>;
}
