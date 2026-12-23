import { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { Activity, applyEvent, emptyActivity, LiveTask, restoreActivity } from "../features/office/sim/activity";
import { loadOffice } from "./queries";
import { OfficeEvent, RunSummary } from "./types";

// 실시간 상태. 첫 화면은 /office 로 되살리고, 그다음 이벤트는 /stream(SSE)으로 이어 받는다.

export const clock = () => performance.now() / 1000;
const KEEP_EVENTS = 400;

interface LiveState {
  connection: "connecting" | "live" | "lost";
  activity: Activity;
  /** 이 탭이 본 이벤트(업무별, 오래된 것부터). */
  events: Record<string, OfficeEvent[]>;
}
export const useLive = create<LiveState>(() => ({ connection: "connecting", activity: emptyActivity(), events: {} }));

export const liveTask = (r: RunSummary): LiveTask => ({ id: r.id, goal: r.goal, agents: r.agents, running: true });

/** 화면을 다시 불러와야 하는 이벤트 종류 → 조회 이름. */
const REFRESH: Record<string, string[]> = {
  run: ["runs", "run"], handoff: ["run", "runs"], step: ["run", "runs"], done: ["run", "runs", "approvals", "insights", "agent"], message: ["run"], status: ["run"], queued: ["run", "runs"],
  warning: ["office"], approval: ["approvals", "run", "runs"], approval_result: ["approvals", "run", "runs"],
};

/** 앱이 켜질 때 한 번 부른다. 돌려주는 함수를 부르면 연결을 끊는다. */
export function connectLive(client: QueryClient): () => void {
  let source: EventSource | null = null, retry = 0, closed = false;
  const pending = new Set<string>();
  let flush = 0;
  const refresh = (keys: string[]) => {
    keys.forEach((k) => pending.add(k));
    if (!flush) flush = window.setTimeout(() => {
      flush = 0;
      for (const key of pending) client.invalidateQueries({ queryKey: [key] });
      pending.clear();
    }, 250);
  };

  const receive = (e: OfficeEvent) => {
    useLive.setState((s) => {
      const seen = s.events[e.task_id] ?? [];
      if (seen.length && seen[seen.length - 1].id >= e.id) return s;
      return { activity: applyEvent(s.activity, e, clock()), events: { ...s.events, [e.task_id]: [...seen, e].slice(-KEEP_EVENTS) } };
    });
    refresh(REFRESH[e.kind] ?? []);
  };

  const open = async () => {
    try {
      const snap = await client.fetchQuery({ queryKey: ["office"], queryFn: loadOffice, staleTime: 0 });
      if (closed) return;
      const events: Record<string, OfficeEvent[]> = {};
      for (const e of snap.events) (events[e.task_id] ??= []).push(e);
      useLive.setState({ activity: restoreActivity(snap.events, snap.active.map(liveTask), clock()), events, connection: "live" });
      source = new EventSource(`/api/stream?after=${snap.cursor}`);
      source.onopen = () => useLive.setState({ connection: "live" });
      source.onmessage = (m) => receive(JSON.parse(m.data));
      source.onerror = () => {
        useLive.setState({ connection: "lost" });
        // 브라우저가 스스로 다시 붙는다. 완전히 닫힌 경우(서버 오류 응답)만 처음부터 다시 연다.
        if (source?.readyState === EventSource.CLOSED) again();
      };
    } catch {
      if (!closed) { useLive.setState({ connection: "lost" }); again(); }
    }
  };
  const again = () => { window.clearTimeout(retry); retry = window.setTimeout(open, 3000); };
  open();
  return () => { closed = true; source?.close(); window.clearTimeout(retry); window.clearTimeout(flush); };
}
