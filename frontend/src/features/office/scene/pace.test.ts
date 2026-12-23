import { expect, test } from "vitest";
import { Pacer } from "./pace";

/** hz 화면에서 10초 동안 1초에 몇 번 그리는지. */
const rate = (hz: number, fps: number) => { const pacer = new Pacer(); let drawn = 0; for (let i = 0; i < hz * 10; i++) if (pacer.ready(100 + i / hz, 1 / fps)) drawn++; return drawn / 10; };

test("화면 주사율이 달라도 고른 프레임에 맞춘다", () => {
  for (const hz of [60, 120, 144, 165]) for (const fps of [15, 30, 45, 60]) expect(Math.abs(rate(hz, fps) - fps)).toBeLessThan(1.5);
});
test("오래 쉬었다 와도 밀린 만큼 몰아서 그리지 않는다", () => {
  const pacer = new Pacer();
  pacer.ready(1, 1 / 30);
  expect(pacer.ready(60, 1 / 30)).toBe(true);
  expect(pacer.ready(60.01, 1 / 30)).toBe(false);
});
