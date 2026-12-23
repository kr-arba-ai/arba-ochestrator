import { StepSpec } from "../../shared/types";

export type Places = Record<string, { x: number; y: number }>;
export const NODE_W = 236, GAP_X = 76, GAP_Y = 128;

/** 앞 단계가 왼쪽, 뒤 단계가 오른쪽에 오도록 놓는다. */
export function autoPlace(steps: Pick<StepSpec, "id" | "after">[]): Places {
  const column = new Map<string, number>();
  const depth = (id: string, seen: string[] = []): number => {
    if (column.has(id)) return column.get(id)!;
    const step = steps.find((s) => s.id === id);
    const d = !step || seen.includes(id) || !step.after.length ? 0 : 1 + Math.max(...step.after.map((a) => depth(a, [...seen, id])));
    column.set(id, d);
    return d;
  };
  const rows = new Map<number, string[]>();
  for (const s of steps) { const c = depth(s.id); rows.set(c, [...(rows.get(c) ?? []), s.id]); }
  const tallest = Math.max(1, ...[...rows.values()].map((r) => r.length)), places: Places = {};
  for (const [c, ids] of rows) ids.forEach((id, i) => { places[id] = { x: c * (NODE_W + GAP_X), y: (i + (tallest - ids.length) / 2) * GAP_Y }; });
  return places;
}

/** from 다음에 to 가 오게 이으면 빙글 도는가. */
export function makesCycle(steps: Pick<StepSpec, "id" | "after">[], from: string, to: string): boolean {
  const before = (id: string, seen = new Set<string>()): boolean => {
    if (id === to) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (steps.find((s) => s.id === id)?.after ?? []).some((a) => before(a, seen));
  };
  return before(from);
}

/** 시작하기 전에 막아야 할 문제. 없으면 빈 글. */
export function planProblem(goal: string, steps: StepSpec[], connected: Set<string>, known: Set<string>): string {
  if (!goal.trim()) return "무엇을 끝낼지 목표를 적어 주세요";
  if (!steps.length) return "단계를 하나 이상 넣어 주세요";
  if (steps.some((s) => !known.has(s.agent))) return "담당이 정해지지 않은 단계가 있습니다";
  if (steps.some((s) => !connected.has(s.agent))) return "연결되지 않은 구성원이 맡은 단계가 있습니다";
  if (steps.some((s) => !s.instruction.trim())) return "할 일이 비어 있는 단계가 있습니다";
  return "";
}
