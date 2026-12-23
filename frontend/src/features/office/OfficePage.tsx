import { LocateFixed, Minus, PanelRight, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { firstLine } from "../../shared/format";
import { useLive } from "../../shared/live";
import { useAgentKinds, useAgents, useApprovals, useOffice, useRun, useRuns } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { Button, Empty, Loading, Segments, toast, useMedia } from "../../shared/ui";
import { Plan } from "../work/actions";
import { CommandBar } from "./panels/CommandBar";
import { FpsControl } from "./panels/FpsControl";
import { AgentPanel, PlanPanel, RunPanel, TasksPanel } from "./panels/Panels";
import { setReplaySpeed, stopReplay, useReplay } from "./replay";
import { OfficeCanvas, OfficeHandle } from "./scene/OfficeCanvas";
import { Dimension, saveDimension, savedDimension } from "./scene/dimension";
import { saveFps, savedFps } from "./scene/pace";
import { FREE } from "./sim/activity";
import { LEAD } from "./sim/layout";
import "./office.css";

type Who = "all" | "online" | "task";
const WHO_KEY = "agent-office.who", NO_TEAMS: string[] = [];

export default function OfficePage() {
  const office = useOffice(), all = useAgents(), teams = useAgentKinds().data?.teams ?? NO_TEAMS, canWork = useCan("operator");
  const live = useLive((s) => s.activity), replay = useReplay((s) => s.replay), activity = replay?.activity ?? live;
  const active = useRuns("running,waiting_approval").data, waiting = useApprovals("pending").data?.length ?? 0;
  const [params, setParams] = useSearchParams(), runId = params.get("run"), agentId = params.get("agent"), run = useRun(runId ?? undefined).data;
  const phone = useMedia("(max-width: 760px)");
  const [open, setOpen] = useState(!phone || !!runId || !!agentId), [plan, setPlan] = useState<{ goal: string; plan: Plan } | null>(null), [target, setTarget] = useState(""), [dimension, setDimension] = useState<Dimension>(() => savedDimension() ?? "3d"), flat = dimension === "2d";
  const [who, setWho] = useState<Who>(() => (localStorage.getItem(WHO_KEY) === "online" ? "online" : "all"));
  const canvas = useRef<OfficeHandle>(null);
  useEffect(() => () => stopReplay(), []);

  const agents = useMemo(() => all.filter((a) => a.enabled), [all]);
  const show = useCallback((next: { run?: string; agent?: string }) => { setPlan(null); setOpen(true); setParams(next, { replace: true }); canvas.current?.follow(next.agent ?? null); }, [setParams]);
  const home = () => { setPlan(null); setParams({}, { replace: true }); canvas.current?.follow(null); };
  const pick = useCallback((id: string | null) => { if (id === LEAD) show({}); else if (id) show({ agent: id }); }, [show]);
  const chooseWho = (w: Who) => { setWho(w); if (w !== "task") localStorage.setItem(WHO_KEY, w); };

  const [fps, setFps] = useState(savedFps), chooseFps = (n: number) => { setFps(n); saveFps(n); };
  const chooseDimension = (d: Dimension) => { setDimension(d); saveDimension(d); };
  const tooHeavy = useCallback((why: "unsupported" | "slow") => {
    if (why === "slow") {
      if (savedDimension()) return;   // 직접 고른 화면은 바꾸지 않는다
      saveDimension("2d");
    }
    setDimension("2d");
    toast(why === "slow" ? "이 기기에서 3D가 느려 2D로 바꿨습니다. 3D 단추로 되돌릴 수 있습니다" : "이 브라우저에서는 3D를 쓸 수 없어 2D로 보여 드립니다");
  }, []);

  const mode = who === "task" && !run ? "all" : who;
  const shown = useMemo(() => {
    if (mode === "all") return null;
    const busy = Object.keys(activity.agents).filter((id) => activity.agents[id].mode !== "free");
    return new Set([LEAD, ...(mode === "online" ? [...agents.filter((a) => a.health.ok).map((a) => a.id), ...busy] : run!.steps.map((s) => s.agent))]);
  }, [mode, agents, run, activity.agents]);
  const board = useMemo(() => (replay ? [{ text: firstLine(replay.goal), note: "다시보기" }] : (active ?? []).map((r) => ({ text: firstLine(r.goal), note: r.steps_total ? `${r.steps_done}/${r.steps_total}` : "" }))), [replay?.goal, active]);

  if (!office.data && office.error) return <Empty title="사무실을 열지 못했습니다" action={<Button onClick={() => office.refetch()}>다시 불러오기</Button>}>{office.error.message}</Empty>;
  if (!office.data || !teams.length) return <Loading label="사무실 문을 여는 중" />;

  const modes = Object.entries(activity.agents).filter(([id]) => id !== LEAD).map(([, a]) => a.mode), number = (m: string) => modes.filter((x) => x === m).length;
  const working = number("working"), online = agents.filter((a) => a.health.ok).length, agent = agents.find((a) => a.id === agentId);
  const close = () => setOpen(false);
  const panel = plan ? <PlanPanel key={plan.goal} {...plan} onStarted={(id) => show({ run: id })} onClose={() => setPlan(null)} />
    : agent ? <AgentPanel agent={agent} work={activity.agents[agent.id] ?? FREE} resting="쉬는 중" onAssign={() => { setTarget(agent.id); document.querySelector<HTMLTextAreaElement>(".command textarea")?.focus(); if (phone) close(); }} onRun={(id) => show({ run: id })} onBack={home} onClose={close} />
      : runId ? <RunPanel id={runId} onBack={home} onClose={close} /> : <TasksPanel onRun={(id) => show({ run: id })} onClose={close} />;

  return <div className={`office ${open || plan ? "with-panel" : ""}`}>
    <h1 className="sr-only">사무실</h1>
    <div className="office-stage">
      <OfficeCanvas flat={flat} fps={fps} ref={canvas} agents={agents} teams={teams} activity={activity} selected={agentId} shown={shown} board={board} inset={{ right: 0, bottom: canWork ? 90 : 0 }} onPick={pick} onTooHeavy={tooHeavy} />
      <div className="office-top">
        <p className="office-count" role="status">{working || waiting ? <>{working > 0 && <span><b className="num">{working}</b>명 작업 중</span>}{waiting > 0 && <span className="wait"><b className="num">{waiting}</b>건 결재 대기</span>}</> : <span>모두 쉬는 중</span>}<span className="muted"><b className="num">{online}</b>/{agents.length}명 연결</span></p>
        <Segments label="보여 줄 사람" value={mode} onChange={chooseWho} options={[["all", "모두"], ["online", "연결된 사람"], ...(run ? [["task", "이 업무만"] as [Who, string]] : [])]} />
      </div>
      {replay && <div className="replay" role="status"><span className="replay-mark">지난 기록 다시보기</span><span className="clip grow">{firstLine(replay.goal, 60)}</span>
        <progress max={replay.total} value={replay.position} aria-label="재생 위치" />
        <Button small variant="quiet" onClick={() => setReplaySpeed(replay.speed === 1 ? 3 : 1)}>{replay.speed === 1 ? "빠르게" : "보통 속도"}</Button><Button small variant="quiet" aria-label="다시보기 끝내기" icon={<X size={17} />} onClick={stopReplay} /></div>}
      <div className="office-zoom"><FpsControl fps={fps} onChange={chooseFps} /><Button small className="dimension" aria-label={flat ? "3D로 보기" : "2D로 보기, 저사양용"} title={flat ? "3D로 보기" : "2D로 보기(저사양용)"} onClick={() => chooseDimension(flat ? "3d" : "2d")}>{flat ? "3D" : "2D"}</Button><Button small aria-label="크게" icon={<Plus size={17} />} onClick={() => canvas.current?.zoomBy(1.3)} /><Button small aria-label="작게" icon={<Minus size={17} />} onClick={() => canvas.current?.zoomBy(1 / 1.3)} /><Button small aria-label="전체 보기" title="전체 보기" icon={<LocateFixed size={17} />} onClick={() => canvas.current?.reset()} /></div>
      {!open && !plan && <Button className="office-open" icon={<PanelRight size={17} />} onClick={() => setOpen(true)}>업무</Button>}
      {canWork && <CommandBar agents={agents} target={target} onTarget={setTarget} onPlan={(goal, p) => { setPlan({ goal, plan: p }); setOpen(true); }} onStarted={(id) => show({ run: id })} />}
    </div>
    {(open || plan) && panel}
  </div>;
}
