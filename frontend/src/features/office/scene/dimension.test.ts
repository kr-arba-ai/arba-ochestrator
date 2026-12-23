import { expect, test } from "vitest";
import { FrameMeter } from "./dimension";

const run = (dt: number, seconds: number, meter = new FrameMeter()) => { let slow = 0; for (let t = 0; t < seconds; t += dt) if (meter.add(dt)) slow++; return slow; };

test("부드러우면 느리다고 하지 않고, 버벅이면 알려 준다", () => {
  expect(run(1 / 60, 20)).toBe(0);
  expect(run(1 / 24, 20)).toBe(0);
  expect(run(1 / 8, 7)).toBe(1);
});
test("탭을 떠났다 온 긴 공백은 느린 것으로 치지 않는다", () => {
  const meter = new FrameMeter();
  expect(run(1 / 60, 3, meter)).toBe(0);
  expect(meter.add(60)).toBe(false);
  expect(run(1 / 60, 10, meter)).toBe(0);
});
