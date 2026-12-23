import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../shared/api";
import { ago, compact, count, dollars, duration } from "../../shared/format";
import { AgentStats } from "../../shared/types";
import { Badge, Empty, Loaded, Page, Segments } from "../../shared/ui";
import { BarChart } from "./BarChart";
import "./insights.css";

interface Day { day: string; calls: number; failed: number; cost_usd: number; tokens_in: number; tokens_out: number }
interface Team { team: string; calls: number; ok: number; cost_usd: number; tokens: number }
interface Approvals { approved: number; rejected: number; expired: number; median_ms: number | null }
interface Data { teams: Team[]; approvals: Approvals; days: Day[]; workers: AgentStats[]; outcomes: Record<string, number>; month_cost_usd: number; monthly_budget_usd: number }
interface Eval { id: number; label: string; mock: boolean; ts: string; results: { case_id: string; score: number | null; passed: boolean }[] }
const short = (day: string) => { const [, m, d] = day.split("-"); return `${+m}/${+d}`; };

export default function InsightsPage() {
  const [days, setDays] = useState<"7" | "14" | "30" | "90">("14"), [measure, setMeasure] = useState<"calls" | "tokens" | "cost">("calls");
  const query = useQuery({ queryKey: ["insights", days], queryFn: () => api.get<Data>(`/insights?days=${days}`), placeholderData: (old) => old });
  return <Page title="현황" lead="에이전트를 얼마나 썼고 얼마나 잘 끝났는지 보여 줍니다." actions={<Segments label="기간" value={days} onChange={setDays} options={[["7", "7일"], ["14", "14일"], ["30", "30일"], ["90", "90일"]]} />}>
    <Loaded query={query}>{(d) => {
      const calls = d.days.reduce((n, x) => n + x.calls, 0), failed = d.days.reduce((n, x) => n + x.failed, 0), tokens = d.days.reduce((n, x) => n + x.tokens_in + x.tokens_out, 0);
      const done = d.outcomes.done ?? 0, stopped = (d.outcomes.failed ?? 0) + (d.outcomes.cancelled ?? 0) + (d.outcomes.paused ?? 0), over = d.monthly_budget_usd > 0 && d.month_cost_usd >= d.monthly_budget_usd;
      const value = (x: Day) => (measure === "calls" ? x.calls : measure === "tokens" ? x.tokens_in + x.tokens_out : x.cost_usd), format = measure === "cost" ? (n: number) => `$${n.toFixed(n < 1 && n > 0 ? 2 : n % 1 ? 1 : 0)}` : compact, name = { calls: "날짜별 모델 호출 수", tokens: "날짜별 토큰", cost: "날짜별 비용" }[measure];
      return <><dl className="tiles">
        <div className="card"><dt>끝낸 업무</dt><dd className="num">{count(done)}건</dd><small>{done + stopped ? `멈춘 업무 ${count(stopped)}건` : "이 기간에 끝난 업무가 없습니다"}</small></div>
        <div className="card"><dt>모델 호출</dt><dd className="num">{count(calls)}회</dd><small>{failed ? `실패 ${count(failed)}회 (${Math.round((failed / calls) * 100)}%)` : "실패 없음"}</small></div>
        <div className="card"><dt>토큰</dt><dd className="num">{compact(tokens)}</dd><small>입력과 출력을 더한 값</small></div>
        <div className="card"><dt>이번 달 비용</dt><dd className="num">{dollars(d.month_cost_usd)}</dd><small className={over ? "over" : ""}>{d.monthly_budget_usd ? `한도 ${dollars(d.monthly_budget_usd)}${over ? "를 넘어 새 일을 멈춥니다" : ""}` : "월 한도 없음"}</small></div>
        <div className="card"><dt>사람 결재</dt><dd className="num">{count(d.approvals.approved + d.approvals.rejected)}건</dd><small>{[d.approvals.rejected && `반려 ${count(d.approvals.rejected)}건`, d.approvals.expired && `시간 지남 ${count(d.approvals.expired)}건`, d.approvals.median_ms != null && `보통 ${duration(d.approvals.median_ms)} 대기`].filter(Boolean).join(", ") || "이 기간에 결재가 없습니다"}</small></div></dl>
        <section className="card pad"><div className="toolbar"><h2>{name}</h2><Segments label="무엇을 볼지" value={measure} onChange={setMeasure} options={[["calls", "호출"], ["tokens", "토큰"], ["cost", "비용"]]} /></div>
          {d.days.some((x) => value(x)) ? <BarChart title={name} format={format} bars={d.days.map((x) => ({ label: short(x.day), value: value(x), detail: `${short(x.day)}${x.failed ? ` · 실패 ${x.failed}회` : ""}` }))} /> : <Empty title="이 기간에는 기록이 없습니다" />}
          {measure === "cost" && <p className="hint">구독 프로그램이 알려 준 비용은 실제 청구액이 아니라 API 단가로 셈한 값입니다.</p>}
          <details><summary>표로 보기</summary><div className="scroll-x"><table><thead><tr><th>날짜</th><th className="num">호출</th><th className="num">실패</th><th className="num">입력 토큰</th><th className="num">출력 토큰</th><th className="num">비용</th></tr></thead><tbody>{[...d.days].reverse().filter((x) => x.calls).map((x) => <tr key={x.day}><td>{x.day}</td><td className="num">{count(x.calls)}</td><td className="num">{count(x.failed)}</td><td className="num">{count(x.tokens_in)}</td><td className="num">{count(x.tokens_out)}</td><td className="num">{dollars(x.cost_usd)}</td></tr>)}</tbody></table></div></details></section>
        {d.teams.length > 0 && <section className="stack"><h2>팀별</h2><div className="card table-card"><table><thead><tr><th>팀</th><th className="num">호출</th><th className="num">성공</th><th className="num">토큰</th><th className="num">비용</th></tr></thead><tbody>
          {d.teams.map((t) => <tr key={t.team}><td>{t.team}</td><td className="num">{count(t.calls)}</td><td className="num">{Math.round((t.ok / t.calls) * 100)}%</td><td className="num">{compact(t.tokens)}</td><td className="num">{dollars(t.cost_usd)}</td></tr>)}</tbody></table></div></section>}
        <section className="stack"><h2>구성원별</h2>{d.workers.length ? <div className="card table-card"><table><thead><tr><th>구성원</th><th className="num">호출</th><th className="num">성공</th><th className="num">보통 걸린 시간</th><th className="num">토큰</th><th className="num">비용</th><th className="num">이번 달 / 한도</th><th>마지막</th></tr></thead><tbody>
          {d.workers.map((w) => <tr key={w.worker_id}><td><Link to={`/agents/${w.worker_id}`}>{w.name}</Link></td><td className="num">{count(w.calls)}</td><td className="num">{Math.round((w.ok / w.calls) * 100)}%</td><td className="num">{duration(w.median_ms)}</td><td className="num">{compact(w.tokens_in + w.tokens_out)}</td><td className="num">{dollars(w.cost_usd)}</td><td className={`num ${w.monthly_usd && w.month_cost_usd! >= w.monthly_usd * 0.8 ? "near" : ""}`}>{dollars(w.month_cost_usd)} / {w.monthly_usd ? dollars(w.monthly_usd) : "없음"}</td><td style={{ whiteSpace: "nowrap" }}>{ago(w.last_at)}</td></tr>)}</tbody></table></div> : <p className="muted">이 기간에 일한 구성원이 없습니다.</p>}</section></>;
    }}</Loaded><Evals /></Page>;
}

function Evals() {
  const query = useQuery({ queryKey: ["evals"], queryFn: () => api.get<Eval[]>("/insights/evals") });
  if (!query.data?.length) return null;
  return <section className="stack"><div><h2>품질 평가 기록</h2><p className="hint">이전 버전에서 돌린 평가입니다. 새 평가는 아직 이전 버전에서 돌려야 합니다.</p></div><div className="card list">{query.data.map((e) => { const passed = e.results.filter((r) => r.passed).length; return <details key={e.id} className="eval"><summary className="list-row"><span className="grow"><b>{e.label || `평가 ${e.id}`}</b> <small>{ago(e.ts)}{e.mock ? " · 가짜 모델" : ""}</small></span>{e.results.length > 0 && <Badge tone={passed === e.results.length ? "good" : "bad"}>{passed}/{e.results.length} 통과</Badge>}</summary>
    <ul>{e.results.map((r, i) => <li key={i}><span className="mono">{r.case_id}</span><span>{r.passed ? "통과" : "실패"}{r.score != null && ` · ${Math.round(r.score * 100) / 100}점`}</span></li>)}</ul></details>; })}</div></section>;
}
