import { ArrowUp } from "lucide-react";
import { KeyboardEvent, useState } from "react";
import { AgentWithHealth } from "../../../shared/types";
import { Button, TextArea } from "../../../shared/ui";
import { newStep, Plan, useWorkActions } from "../../work/actions";

const PLANNER = "";
/** 사무실에서 바로 일을 맡기는 입력칸. 감독에게 맡기면 계획을 먼저 보여 주고, 한 사람에게 맡기면 바로 시작한다. */
export function CommandBar({ agents, target, onTarget, onPlan, onStarted }: {
  agents: AgentWithHealth[]; target: string; onTarget: (id: string) => void; onPlan: (goal: string, plan: Plan) => void; onStarted: (runId: string) => void;
}) {
  const [goal, setGoal] = useState(""), { start, propose, requestPlan } = useWorkActions(), busy = start.isPending || propose.isPending;
  const ready = agents.filter((a) => a.enabled && a.health.ok), known = target === PLANNER || ready.some((a) => a.id === target);
  const send = async () => {
    const text = goal.trim();
    if (!text || busy || !known) return;
    try {
      if (target === PLANNER) { const plan = await requestPlan(text); if (!plan) return; onPlan(text, plan); }
      else onStarted((await start.mutateAsync({ goal: text, steps: [newStep(target, text, 1)] })).id);
      setGoal("");
    } catch { /* 오류 알림은 useWorkActions 가 띄운다. 적은 글은 지우지 않는다 */ }
  };
  const key = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  return <form className="command" onSubmit={(e) => { e.preventDefault(); send(); }}>
    <TextArea aria-label="맡길 일" placeholder={ready.length ? "맡길 일을 적어 주세요" : "연결된 구성원이 없습니다. 구성원 화면에서 연결을 확인해 주세요"} minRows={1} maxRows={6} value={goal} onValue={setGoal} onKeyDown={key} disabled={!ready.length} />
    <div className="command-foot">
      <select aria-label="맡을 사람" value={known ? target : "?"} onChange={(e) => onTarget(e.target.value)}>
        <option value={PLANNER}>감독이 나눠서 맡기기</option>{!known && <option value="?" disabled>연결되지 않은 구성원</option>}
        {ready.map((a) => <option key={a.id} value={a.id}>{a.label}에게 바로</option>)}</select>
      {propose.isPending && <small role="status">감독이 계획을 세우고 있습니다</small>}
      <Button type="submit" variant="primary" aria-label={target === PLANNER ? "계획 받기" : "시작"} title={target === PLANNER ? "계획 받기" : "시작"} busy={busy} disabled={!goal.trim() || !known} icon={<ArrowUp size={18} />} />
    </div></form>;
}
