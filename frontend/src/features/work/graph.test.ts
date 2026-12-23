import { describe, expect, it } from "vitest";
import { newStep } from "./actions";
import { autoPlace, makesCycle, planProblem } from "./graph";

const steps = [newStep("a", "1", 1), newStep("b", "2", 2, ["s1"]), newStep("c", "3", 3, ["s1"]), newStep("a", "4", 4, ["s2", "s3"])];
describe("작업 흐름", () => {
  it("뒤 단계를 오른쪽에 놓고 겹치지 않게 한다", () => {
    const p = autoPlace(steps);
    expect(p.s1.x).toBeLessThan(p.s2.x); expect(p.s2.x).toBe(p.s3.x); expect(p.s2.y).not.toBe(p.s3.y); expect(p.s4.x).toBeGreaterThan(p.s3.x);
  });
  it("빙글 도는 연결을 알아챈다", () => {
    expect(makesCycle(steps, "s4", "s1")).toBe(true); expect(makesCycle(steps, "s1", "s1")).toBe(true); expect(makesCycle(steps, "s2", "s3")).toBe(false);
  });
  it("시작할 수 없는 이유를 알려 준다", () => {
    const all = new Set(["a", "b", "c"]);
    expect(planProblem("목표", steps, all, all)).toBe("");
    expect(planProblem(" ", steps, all, all)).toMatch("목표"); expect(planProblem("목표", steps, new Set(["a"]), all)).toMatch("연결");
  });
});
