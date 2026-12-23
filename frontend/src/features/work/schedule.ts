import { Schedule } from "../../shared/types";

export const DAYS = ["월", "화", "수", "목", "금", "토", "일"];   // 서버와 같이 월요일이 0

export function daysText(days: number[]): string {
  const key = [...days].sort((a, b) => a - b).join("");
  if (key === "0123456") return "매일";
  if (key === "01234") return "평일";
  if (key === "56") return "주말";
  return `매주 ${key.split("").map((d) => DAYS[+d]).join(", ")}`;
}

/** 다음에 시작할 때. 서버와 화면이 같은 시간대에 있다고 본다. 꺼 두었으면 null. */
export function nextRun(s: Pick<Schedule, "days" | "at_time" | "enabled" | "last_date">, now = new Date()): Date | null {
  if (!s.enabled) return null;
  const [hour, minute] = s.at_time.split(":").map(Number);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, hour, minute);
    const date = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
    if (s.days.includes((at.getDay() + 6) % 7) && at > now && s.last_date !== date) return at;
  }
  return null;
}
