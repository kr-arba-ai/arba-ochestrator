import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { clock } from "../../../shared/live";
import { Agent, AgentWithHealth } from "../../../shared/types";
import { useMedia } from "../../../shared/ui";
import { useTheme } from "../../../app/theme";
import { Activity, FREE } from "../sim/activity";
import { buildLayout, LEAD } from "../sim/layout";
import { OfficeSimulation } from "../sim/simulation";
import { OfficeView, residentsOf } from "./view";

export interface OfficeHandle { zoomBy: (f: number) => void; reset: () => void; follow: (id: string | null) => void }
interface Props {
  agents: AgentWithHealth[]; teams: string[]; activity: Activity; selected: string | null; shown: Set<string> | null;
  board: { text: string; note: string }[]; inset: { right: number; bottom: number };
  /** 가벼운 2D 로 그린다. */
  flat: boolean; fps: number;
  onPick: (id: string | null) => void;
  /** 3D 를 못 쓰는 브라우저이거나 너무 느릴 때. */
  onTooHeavy: (why: "unsupported" | "slow") => void;
}
const BUBBLE_SECONDS = 9, NAME_HEIGHT = 20, NAME_ZOOM = 0.55, OFFLINE_NAME_ZOOM = 0.95;

/** 장면을 그리고, 머리 위 이름표와 말풍선을 HTML 로 얹는다. */
export const OfficeCanvas = forwardRef<OfficeHandle, Props>(function OfficeCanvas({ agents, teams, activity, selected, shown, board, inset, flat, fps, onPick, onTooHeavy }, ref) {
  const host = useRef<HTMLDivElement>(null), stage = useRef<OfficeView | null>(null), sim = useRef<OfficeSimulation | null>(null), tags = useRef(new Map<string, HTMLDivElement>());
  const theme = useTheme((s) => s.theme), still = useMedia("(prefers-reduced-motion: reduce)");
  const latest = useRef({ onPick, onTooHeavy, selected, activity, shown, board, inset, fps });
  latest.current = { onPick, onTooHeavy, selected, activity, shown, board, inset, fps };
  // 사람이나 자리가 바뀔 때만 장면을 다시 만든다. 이름 같은 글자는 이름표에만 쓰인다.
  const roster = JSON.stringify(agents.map((a) => [a.id, a.team, a.look, a.health.ok]));
  const layout = useMemo(() => buildLayout(agents.map((a: Agent) => ({ id: a.id, team: a.team })), teams), [roster, teams]);

  useEffect(() => {
    let left = false;
    // 고른 화면의 코드만 내려받는다. 2D 에서는 용량이 큰 3D 코드를 받지 않는다.
    const load = flat ? import("./flat").then((m) => m.FlatStage) : import("./stage").then((m) => m.Stage);
    load.then((View) => {
      if (left) return;
      const now = latest.current, next = new OfficeSimulation(layout, [LEAD, ...agents.map((a) => a.id)], Math.random, clock());
      if (sim.current) next.adopt(sim.current);
      next.setActivity(now.activity);
      sim.current = next;
      const s = stage.current = new View(host.current!, {
        layout, residents: residentsOf(agents), simulation: next, theme, still,
        onPick: (id) => latest.current.onPick(id), onSlow: () => latest.current.onTooHeavy("slow"),
        onFrame: (place, zoom) => placeTags(tags.current, place, zoom, latest.current.selected),
      });
      s.setInset(now.inset.right, now.inset.bottom); s.setShown(now.shown); s.setSelected(now.selected); s.setBoard(now.board); s.setFps(now.fps);
    }).catch((e) => {
      console.warn("사무실 화면을 열 수 없습니다", e);
      if (!left && !flat) latest.current.onTooHeavy("unsupported");
    });
    return () => { left = true; stage.current?.dispose(); stage.current = null; };
    // 나머지 값은 아래 효과가 따로 넣는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, theme, still, flat]);

  useEffect(() => { sim.current?.setActivity(activity); }, [activity]);
  useEffect(() => { stage.current?.setShown(shown); }, [shown]);
  useEffect(() => { stage.current?.setSelected(selected); }, [selected]);
  useEffect(() => { stage.current?.setBoard(board); }, [board]);
  useEffect(() => { stage.current?.setFps(fps); }, [fps]);
  useEffect(() => { stage.current?.setInset(inset.right, inset.bottom); }, [inset.right, inset.bottom]);
  useImperativeHandle(ref, () => ({ zoomBy: (f) => stage.current?.zoomBy(f), reset: () => stage.current?.reset(), follow: (id) => stage.current?.follow(id) }), []);

  const people = [{ id: LEAD, name: "감독", online: true }, ...agents.map((a) => ({ id: a.id, name: a.label, online: a.health.ok }))];
  return <div className="office-canvas" ref={host}><div className="tags" aria-hidden>{people.map((p) => (
    <div key={p.id} className="tag" ref={(el) => { if (el) tags.current.set(p.id, el); else tags.current.delete(p.id); }}>
      <Bubble work={activity.agents[p.id] ?? FREE} />
      <span className={`tag-name ${activity.agents[p.id]?.mode ?? "free"} ${p.online ? "" : "off"} ${p.id === selected ? "on" : ""}`}><i />{p.name}</span>
    </div>))}</div></div>;
});

function Bubble({ work }: { work: Activity["agents"][string] }) {
  const [, redraw] = useState(0), left = work.say ? BUBBLE_SECONDS - (clock() - work.sayAt) : 0;
  const keep = work.mode === "approval" || work.mode === "error";
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => redraw((n) => n + 1), left * 1000 + 50);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work.sayAt]);
  return work.say && (left > 0 || keep) ? <span className={`bubble ${work.mode}`} key={work.sayAt}><span>{work.say}</span></span> : null;
}

/** 이름표를 머리 위에 놓는다. 겹치면 위로 밀고, 멀리서 볼 때는 바쁘거나 연결된 사람의 이름만 남긴다. */
function placeTags(tags: Map<string, HTMLDivElement>, place: (id: string) => { x: number; y: number; visible: boolean } | null, zoom: number, selected: string | null) {
  const items = [...tags].map(([id, el]) => ({ id, el, at: place(id) })).sort((a, b) => (b.at?.y ?? 0) - (a.at?.y ?? 0));
  const used: { x: number; top: number; bottom: number; w: number }[] = [];
  for (const { id, el, at } of items) {
    const name = el.lastElementChild as HTMLElement, bubble = el.querySelector<HTMLElement>(".bubble"), idle = name.classList.contains("free") && !bubble;
    const hidden = !at?.visible || (idle && id !== selected && zoom < (name.classList.contains("off") ? OFFLINE_NAME_ZOOM : NAME_ZOOM));
    el.style.display = hidden ? "none" : "";
    if (hidden || !at) continue;
    const w = Math.max(name.offsetWidth, bubble?.offsetWidth ?? 0), h = NAME_HEIGHT + (bubble ? bubble.offsetHeight + 5 : 0);
    let y = at.y;
    // 아래에 있는 것부터 놓았으므로, 겹치는 칸 위로 한 번씩 올라가면 된다
    for (const u of used.sort((a, b) => b.bottom - a.bottom)) if (Math.abs(u.x - at.x) < (u.w + w) / 2 && y > u.top && y - h < u.bottom) y = u.top - 1;
    used.push({ x: at.x, top: y - h, bottom: y, w });
    el.style.transform = `translate(${at.x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    el.style.zIndex = String(Math.round(at.y) + (el.childElementCount > 1 ? 5000 : 0));
  }
}
