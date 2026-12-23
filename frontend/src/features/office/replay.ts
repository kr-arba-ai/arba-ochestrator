import { create } from "zustand";
import { api } from "../../shared/api";
import { clock } from "../../shared/live";
import { OfficeEvent } from "../../shared/types";
import { Activity, applyEvent, emptyActivity } from "./sim/activity";

// 다시보기: 지난 업무의 실제 이벤트를 시간만 줄여서 사무실에 다시 흘려보낸다.
export interface Cue { at: number; event: OfficeEvent }
const SHORTEST = 0.35, LONGEST = 2.6, WALK = 4;   // 이벤트 사이 간격(초). 일을 맡긴 뒤에는 책상까지 걸어갈 시간을 준다

export function compress(events: OfficeEvent[]): Cue[] {
  let at = 0.5;
  return events.map((event, i) => {
    if (i) {
      const before = events[i - 1], real = (new Date(event.ts).getTime() - new Date(before.ts).getTime()) / 1000;
      const slow = before.kind === "handoff" || before.kind === "approval";
      at += slow ? WALK : Math.min(LONGEST, Math.max(SHORTEST, real));
    }
    return { at, event };
  });
}

interface Replay { runId: string; goal: string; position: number; total: number; speed: number; activity: Activity }
export const useReplay = create<{ replay: Replay | null }>(() => ({ replay: null }));
let timer = 0;

export function stopReplay() { window.clearInterval(timer); useReplay.setState({ replay: null }); }

export async function startReplay(runId: string, goal: string) {
  const cues = compress(await api.get<OfficeEvent[]>(`/runs/${runId}/events`));
  if (!cues.length) throw new Error("이 업무에는 남아 있는 기록이 없습니다");
  stopReplay();
  const total = cues[cues.length - 1].at + 6;
  let next = 0, last = clock();
  useReplay.setState({ replay: { runId, goal, position: 0, total, speed: 1, activity: emptyActivity() } });
  timer = window.setInterval(() => {
    const r = useReplay.getState().replay;
    if (!r) return;
    const now = clock(), position = r.position + (now - last) * r.speed;
    last = now;
    let activity = r.activity;
    while (next < cues.length && cues[next].at <= position) activity = applyEvent(activity, cues[next++].event, now);
    if (position >= total) stopReplay();
    else useReplay.setState({ replay: { ...r, position, activity } });
  }, 100);
}
export const setReplaySpeed = (speed: number) => useReplay.setState((s) => (s.replay ? { replay: { ...s.replay, speed } } : s));
