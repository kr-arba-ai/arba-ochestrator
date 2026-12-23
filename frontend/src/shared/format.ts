import { RunStatus, StepStatus } from "./types";

export type Tone = "neutral" | "work" | "wait" | "bad" | "good";

export const RUN_LABEL: Record<RunStatus, [string, Tone]> = {
  running: ["진행 중", "work"], waiting_approval: ["결재 대기", "wait"], done: ["완료", "good"], failed: ["실패", "bad"],
  cancelled: ["중지함", "neutral"], paused: ["일시 정지", "wait"], interrupted: ["중단됨", "neutral"],
};
export const STEP_LABEL: Record<StepStatus, [string, Tone]> = {
  pending: ["대기", "neutral"], waiting_approval: ["결재 대기", "wait"], queued: ["차례 대기", "neutral"], running: ["작업 중", "work"], done: ["완료", "good"],
  failed: ["실패", "bad"], cancelled: ["중지함", "neutral"], skipped: ["건너뜀", "neutral"], interrupted: ["중단됨", "neutral"],
};

const DAY = 86_400_000;
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const at = new Date(iso), gap = now - at.getTime();
  if (gap < 60_000) return "방금";
  if (gap < 3_600_000) return `${Math.floor(gap / 60_000)}분 전`;
  if (gap < DAY) return `${Math.floor(gap / 3_600_000)}시간 전`;
  if (gap < 7 * DAY) return `${Math.floor(gap / DAY)}일 전`;
  return at.toLocaleDateString("ko-KR", { year: at.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric", month: "long", day: "numeric" });
}
export const dateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function duration(ms: number | null | undefined): string {
  if (ms == null) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)}초`;
  const minutes = Math.floor(s / 60);
  return minutes < 60 ? `${minutes}분 ${Math.round(s % 60)}초` : `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
}
export const between = (from: string | null, to: string | null) => (from ? duration((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) : "");

export const count = (n: number) => n.toLocaleString("ko-KR");
export const compact = (n: number) => (n < 10_000 ? count(n) : `${(n / 10_000).toLocaleString("ko-KR", { maximumFractionDigits: n < 1_000_000 ? 1 : 0 })}만`);
export const dollars = (n: number | null | undefined) => (n == null ? "" : n === 0 ? "$0" : n < 0.01 ? "$0.01 미만" : `$${n.toFixed(2)}`);
export const bytes = (n: number) => (n < 1024 ? `${n}B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1024 ** 2).toFixed(1)}MB`);
export const firstLine = (text: string, max = 80) => { const line = text.trim().split("\n")[0] ?? ""; return line.length > max ? `${line.slice(0, max)}…` : line; };
