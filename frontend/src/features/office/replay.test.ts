import { expect, it } from "vitest";
import { compress } from "./replay";

const at = (id: number, kind: string, seconds: number) => ({ id, task_id: "t", agent: "a", kind, data: {}, ts: new Date(seconds * 1000).toISOString() });
it("긴 침묵은 줄이고 순서는 지킨다", () => {
  const cues = compress([at(1, "run", 0), at(2, "handoff", 0), at(3, "tool", 1), at(4, "done", 4000)]);
  expect(cues.map((c) => c.event.id)).toEqual([1, 2, 3, 4]);
  expect(cues[2].at - cues[1].at).toBeCloseTo(4);
  expect(cues[3].at).toBeLessThan(12);
});
