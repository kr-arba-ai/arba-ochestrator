import { expect, test } from "vitest";
import { daysText, nextRun } from "./schedule";

const monday = new Date(2026, 11, 21, 9, 5);
const every = { days: [0], at_time: "09:00", enabled: true, last_date: null };

test("요일을 짧게 읽는다", () => {
  expect([daysText([4, 0, 1, 2, 3]), daysText([5, 6]), daysText([0, 2]), daysText([0, 1, 2, 3, 4, 5, 6])]).toEqual(["평일", "주말", "매주 월, 수", "매일"]);
});

test("다음 시작 시각", () => {
  expect(nextRun({ ...every, at_time: "10:00" }, monday)).toEqual(new Date(2026, 11, 21, 10, 0));
  expect(nextRun(every, monday)).toEqual(new Date(2026, 11, 28, 9, 0));
  expect(nextRun({ ...every, at_time: "10:00", last_date: "2026-12-21" }, monday)).toEqual(new Date(2026, 11, 28, 10, 0));
  expect(nextRun({ ...every, enabled: false }, monday)).toBeNull();
});
