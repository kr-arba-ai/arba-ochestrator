import type { OfficeEvent } from "../../../shared/types";
import { LEAD } from "./layout";
import { AgentWork } from "./types";

// 서버 이벤트 → "누가 지금 무엇을 하는가". 실시간, 새로고침 직후, 다시보기가 모두 이 함수 하나를 쓴다.

export interface Visit { to: string; at: number }
export interface LiveTask { id: string; goal: string; agents: string[]; running: boolean }
export interface Activity { agents: Record<string, AgentWork>; tasks: Record<string, LiveTask>; visits: Visit[] }

export const emptyActivity = (): Activity => ({ agents: {}, tasks: {}, visits: [] });
export const FREE: AgentWork = { mode: "free", taskId: "", stepId: "", instruction: "", tool: "", toolAt: 0, say: "", sayAt: 0, since: 0 };

const TOOL_LABEL: Record<string, string> = {
  read_file: "파일 읽는 중", Read: "파일 읽는 중", list_files: "폴더 살펴보는 중", Glob: "파일 찾는 중", Grep: "내용 찾는 중",
  write_file: "파일 쓰는 중", Write: "파일 쓰는 중", Edit: "파일 고치는 중", file_change: "파일 고치는 중",
  run_command: "명령 실행 중", Bash: "명령 실행 중", command_execution: "명령 실행 중", search_knowledge: "자료 찾는 중", web_search: "웹 검색 중", WebSearch: "웹 검색 중",
};
export const toolLabel = (name: string) => TOOL_LABEL[name] ?? `${name.replace(/^mcp__/, "").replace(/__/g, " · ")} 사용 중`;

const plain = (text: unknown) => String(text ?? "").replace(/[#*`>]/g, "").replace(/\s+/g, " ").trim();

/** 이벤트 하나를 반영한 새 상태. now 는 초 단위 시계(다시보기에서는 재생 시계). */
export function applyEvent(state: Activity, e: OfficeEvent, now: number): Activity {
  const d = e.data, agents = { ...state.agents }, tasks = { ...state.tasks };
  let visits = state.visits;
  const set = (id: string, patch: Partial<AgentWork>) => {
    const old = agents[id] ?? FREE;
    agents[id] = { ...old, ...patch, since: patch.mode && patch.mode !== old.mode ? now : old.since };
  };
  const say = (text: string) => ({ say: text.length > 60 ? `${text.slice(0, 59)}…` : text, sayAt: now });
  const task = (): LiveTask => tasks[e.task_id] ?? { id: e.task_id, goal: "", agents: [], running: true };
  /** 이 업무 때문에 바빴던 사람만 고친다(다른 업무로 옮겨 간 사람은 건드리지 않는다). */
  const mine = (id: string) => agents[id]?.taskId === e.task_id;

  switch (e.kind) {
    case "run":
      tasks[e.task_id] = { ...task(), goal: d.goal ?? task().goal, agents: d.agents ?? task().agents, running: true };
      for (const id of d.agents ?? []) if (!agents[id] || ["free", "done", "error"].includes(agents[id].mode)) set(id, { mode: "standby", taskId: e.task_id, stepId: "", tool: "" });
      set(LEAD, { mode: "working", taskId: e.task_id, ...say("업무를 나누는 중") });
      break;
    case "handoff":
      if (!d.to) break;   // 이전 버전이 세션 번호를 남기던 이벤트
      tasks[e.task_id] = { ...task(), agents: [...new Set([...task().agents, d.to])], running: true };
      set(d.to, { mode: "working", taskId: e.task_id, stepId: d.step ?? "", instruction: d.instruction ?? "", tool: "", ...say("맡았습니다!") });
      set(LEAD, { mode: "working", taskId: e.task_id, ...say(plain(d.instruction) || "부탁합니다") });
      visits = [...visits.filter((v) => now - v.at < 20), { to: d.to, at: now }].slice(-6);
      break;
    case "status":
      if (d.state === "working") set(e.agent, { mode: "working", taskId: e.task_id });
      else if (d.state === "error") set(e.agent, { mode: "error", taskId: e.task_id, ...say(plain(d.message) || "문제가 생겼어요") });
      else if (mine(e.agent)) set(e.agent, { mode: "done", tool: "" });
      break;
    case "tool": set(e.agent, { mode: "working", taskId: e.task_id, tool: d.name ?? "", toolAt: now, ...say(toolLabel(d.name ?? "")) }); break;
    case "rag": if (e.agent !== LEAD) set(e.agent, { tool: "search_knowledge", toolAt: now, ...say("관련 자료 찾는 중") }); break;
    case "message": set(e.agent, say(plain(d.text))); break;
    case "queued":   // 다른 업무를 하느라 바쁜 사람은 하던 모습 그대로 둔다
      if (!["working", "approval"].includes(agents[e.agent]?.mode)) set(e.agent, { mode: "queued", taskId: e.task_id, stepId: d.step ?? "", ...say("앞의 일을 끝내고 할게요") });
      break;
    case "approval": set(e.agent, { mode: "approval", taskId: e.task_id, stepId: d.step ?? "", ...say(`결재 부탁드려요: ${d.tool ? toolLabel(d.tool).replace(/ 중$/, "") : plain(d.instruction)}`) }); break;
    case "approval_result": if (mine(e.agent)) set(e.agent, { mode: "working", ...say(d.approved ? "승인받았어요!" : "반려됐어요") }); break;
    case "verify": set(e.agent, say(d.passed ? "확인 통과!" : "확인에 걸려서 다시 할게요")); break;
    case "warning": case "tool_denied": set(e.agent, say(plain(d.text ?? `${d.name} 사용이 막혔어요`))); break;
    case "guard": set(e.agent, say("개인정보를 가리고 보냈어요")); break;
    case "step":
      if (mine(e.agent)) set(e.agent, { mode: d.state === "failed" ? "error" : "done", tool: "" });
      break;
    case "done": {
      tasks[e.task_id] = { ...task(), running: false };
      for (const id of Object.keys(agents)) if (mine(id) && !["done", "error"].includes(agents[id].mode)) set(id, { mode: "free", taskId: "", tool: "" });
      const others = Object.values(tasks).some((t) => t.running);
      set(LEAD, { mode: others ? "working" : d.status === "done" ? "done" : "free", ...say(d.status === "done" ? "수고하셨습니다!" : "업무가 멈췄어요") });
      break;
    }
  }
  return { agents, tasks, visits };
}

/** 새로고침 직후: 지난 이벤트로 현재 상태를 되살린다. 이미 끝난 업무의 축하나 오류는 되풀이하지 않는다. */
export function restoreActivity(events: OfficeEvent[], activeTasks: LiveTask[], now: number): Activity {
  const active = new Set(activeTasks.map((t) => t.id));
  let state: Activity = { ...emptyActivity(), tasks: Object.fromEntries(activeTasks.map((t) => [t.id, t])) };
  for (const e of events) if (active.has(e.task_id)) state = applyEvent(state, e, now);
  const agents = Object.fromEntries(Object.entries(state.agents).map(([id, a]) => [id, a.mode === "done" ? { ...a, mode: "free" as const } : a]));
  return { agents, tasks: state.tasks, visits: [] };
}
