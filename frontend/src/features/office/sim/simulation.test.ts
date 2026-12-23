import { describe, expect, it } from "vitest";
import type { OfficeEvent } from "../../../shared/types";
import { applyEvent, emptyActivity, restoreActivity } from "./activity";
import { buildLayout, LEAD, PASSABLE } from "./layout";
import { Navigator } from "./pathfinding";
import { OfficeSimulation } from "./simulation";

const TEAMS = ["총괄", "개발팀", "품질팀"];
const seats = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, team: TEAMS[1 + (i % 2)] }));
const seeded = (seed = 7) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const nearSeat = (sim: OfficeSimulation, p: { x: number; z: number }) => sim.layout.spots.some((s) => s.seatHeight > 0 && Math.hypot(s.pos.x - p.x, s.pos.z - p.z) < 0.5);
let id = 0;
const event = (agent: string, kind: string, data = {}, task_id = "t1"): OfficeEvent => ({ id: ++id, task_id, agent, kind, data, ts: "2026-01-01T00:00:00Z" });
const office = (n = 6) => new OfficeSimulation(buildLayout(seats(n), TEAMS), [LEAD, ...seats(n).map((s) => s.id)], seeded());
const run = (sim: OfficeSimulation, seconds: number, each?: () => void) => { for (let t = 0; t < seconds; t += 0.25) { sim.step(0.25); each?.(); } };

describe("배치", () => {
  it.each([1, 6, 18, 40])("구성원이 %i명이어도 모든 자리에 걸어갈 수 있다", (n) => {
    const layout = buildLayout(seats(n), TEAMS), nav = new Navigator(layout);
    const from = layout.spots.find((s) => s.kind === "coffee")!.approach;
    for (const s of layout.spots) {
      expect(nav.isFree(s.approach), `${s.id} 앞이 막힘`).toBe(true);
      expect(nav.path(from, s.approach), `${s.id} 로 가는 길 없음`).not.toBeNull();
    }
    expect(Object.keys(layout.desks)).toHaveLength(n + 1);
  });
});

describe("일하는 모습", () => {
  it("일을 맡으면 자기 책상으로 가서 타자를 친다", () => {
    const sim = office();
    run(sim, 40);
    sim.setActivity(applyEvent(emptyActivity(), event(LEAD, "handoff", { to: "a1", instruction: "정리" }), sim.now));
    run(sim, 20);
    expect(sim.people.get("a1")).toMatchObject({ pose: "type", arrived: true, spot: { id: sim.layout.desks.a1 } });
  });

  it("감독은 맡긴 사람에게 들렀다가 돌아온다", () => {
    const sim = office();
    sim.setActivity(applyEvent(emptyActivity(), event(LEAD, "handoff", { to: "a1" }), sim.now));
    let talked = false;
    run(sim, 30, () => { const p = sim.people.get(LEAD)!; talked ||= p.intent.startsWith("visit") && p.pose === "talk"; });
    expect(talked).toBe(true);
    expect(sim.people.get(LEAD)!.spot!.id).toBe(sim.layout.desks[LEAD]);
  });

  it("결재를 기다리면 결재대 앞에서 손을 들고, 끝나면 쉰다", () => {
    const sim = office();
    let a = applyEvent(emptyActivity(), event("a2", "approval", { tool: "write_file" }), 0);
    sim.setActivity(a);
    run(sim, 25);
    expect(sim.people.get("a2")).toMatchObject({ pose: "raise", spot: { kind: "approval" } });
    a = applyEvent(applyEvent(a, event("a2", "step", { state: "done" }), sim.now), event(LEAD, "done", { status: "done" }), sim.now);
    sim.setActivity(a);
    run(sim, 1);
    expect(sim.people.get("a2")!.pose).toBe("cheer");
    run(sim, 10);
    expect(sim.people.get("a2")!.intent).toMatch(/^rest:/);
  });

  it("자리를 겹쳐 앉지 않고, 가구를 뚫고 다니지 않는다", () => {
    const sim = office(12), solid = sim.layout.furniture.filter((f) => !PASSABLE.has(f.type)), kinds = new Set<string>();
    run(sim, 600, () => {
      const used = [...sim.people.values()].map((p) => p.spot?.id).filter(Boolean);
      expect(new Set(used).size).toBe(used.length);
      for (const p of sim.people.values()) {
        if (p.arrived) kinds.add(p.intent);
        // 앉았다 일어나는 첫걸음과 마지막 한 걸음은 가구에 닿을 수 있다.
        else if (p.route.length > 1 && !nearSeat(sim, p.pos)) {
          const hit = solid.find((f) => { const turned = Math.abs(Math.sin(f.rot)) > 0.5; return Math.abs(p.pos.x - f.x) < (turned ? f.d : f.w) / 2 && Math.abs(p.pos.z - f.z) < (turned ? f.w : f.d) / 2; });
          expect(hit, `${p.id} (${p.intent})`).toBeUndefined();
        }
      }
    });
    expect(kinds.size).toBeGreaterThanOrEqual(8);
  });
});

describe("이벤트 해석", () => {
  it("끝난 업무는 새로고침해도 다시 바빠지지 않는다", () => {
    const events = [event(LEAD, "handoff", { to: "a1" }, "old"), event(LEAD, "handoff", { to: "a2" }, "live")];
    const state = restoreActivity(events, [{ id: "live", goal: "g", agents: ["a2"], running: true }], 0);
    expect(state.agents.a1).toBeUndefined();
    expect(state.agents.a2.mode).toBe("working");
    expect(state.visits).toEqual([]);
  });

  it("다른 업무가 끝나도 지금 일하는 사람은 그대로다", () => {
    let s = applyEvent(emptyActivity(), event(LEAD, "handoff", { to: "a1" }, "one"), 0);
    s = applyEvent(s, event(LEAD, "handoff", { to: "a1" }, "two"), 1);
    s = applyEvent(s, event(LEAD, "done", { status: "done" }, "one"), 2);
    expect(s.agents.a1).toMatchObject({ mode: "working", taskId: "two" });
  });
});
