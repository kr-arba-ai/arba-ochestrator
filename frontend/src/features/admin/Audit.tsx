import { useInfiniteQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { api, query as params } from "../../shared/api";
import { dateTime } from "../../shared/format";
import { Button, Empty, Loading } from "../../shared/ui";

interface Entry { id: number; ts: string; actor: string; action: string; target: string; detail: Record<string, unknown> }
const ACTION: Record<string, string> = {
  "control.halt": "전체 멈춤", "control.release": "전체 멈춤 풀기", "agent.release": "자동 정지 풀기", "schedule.create": "반복 예약", "schedule.update": "반복 켜기·끄기", "schedule.delete": "반복 지움", "schedule.run": "반복 업무 시작",
  "export.agents": "구성원 대장 내려받기", "export.audit": "감사 기록 내려받기", "export.tools": "도구 사용 내려받기",
  "agent.move": "구성원 팀 이동", "run.start": "업무 시작", "run.cancel": "업무 중지", "run.resume": "업무 이어 하기", "plan.propose": "계획 요청", "approval.approve": "결재 승인", "approval.reject": "결재 반려", "agent.create": "구성원 추가", "agent.update": "구성원 수정", "agent.delete": "구성원 지움",
  "knowledge.add": "문서 추가", "knowledge.import": "폴더에서 문서 넣기", "knowledge.delete": "문서 지움", "knowledge.options": "지식 설정", "rules.update": "규칙 수정", "tools.update": "외부 도구 수정", "user.create": "사용자 추가", "user.update": "사용자 수정", "session.login": "로그인", "session.setup": "첫 관리자 생성",
};
const GROUPS: [string, string][] = [["", "모든 기록"], ["run", "업무"], ["schedule", "반복 업무"], ["control", "전체 멈춤"], ["approval", "결재"], ["agent", "구성원"], ["knowledge", "지식"], ["rules", "규칙"], ["tools", "외부 도구"], ["user", "사용자"], ["session", "로그인"], ["export", "내려받기"]];
const PAGE = 100;

export function Audit() {
  const [group, setGroup] = useState(""), [days, setDays] = useState("30");
  const query = useInfiniteQuery({ queryKey: ["audit", group], initialPageParam: 0, queryFn: ({ pageParam }) => api.get<Entry[]>(`/admin/audit${params({ before: pageParam || undefined, action: group, limit: PAGE })}`), getNextPageParam: (last) => (last.length === PAGE ? last[PAGE - 1].id : undefined) });
  const rows = query.data?.pages.flat() ?? [], show = (d: Entry["detail"]) => Object.entries(d).filter(([, v]) => v !== null && v !== "").map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ");
  return <><div className="toolbar"><p className="muted">누가 언제 무엇을 바꿨는지 남긴 기록입니다. 여기서 지우거나 고칠 수 없습니다.</p><div className="actions"><select className="auto" aria-label="종류" value={group} onChange={(e) => setGroup(e.target.value)}>{GROUPS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      <select className="auto" aria-label="내려받을 기간" value={days} onChange={(e) => setDays(e.target.value)}><option value="7">최근 7일</option><option value="30">최근 30일</option><option value="90">최근 90일</option><option value="366">최근 1년</option></select>
      <a className="button" href={`/api/export/audit?days=${days}`} download><Download size={16} />감사 기록</a><a className="button" href={`/api/export/tools?days=${days}`} download><Download size={16} />도구 사용 기록</a></div></div>
    {query.isPending ? <Loading /> : query.error ? <Empty title="불러오지 못했습니다" action={<Button onClick={() => query.refetch()}>다시 불러오기</Button>} /> : rows.length ? <div className="card table-card"><table><thead><tr><th>시각</th><th>사람</th><th>한 일</th><th>자세히</th></tr></thead><tbody>
      {rows.map((r) => <tr key={r.id}><td className="nowrap">{dateTime(r.ts)}</td><td className="nowrap">{r.actor}</td><td className="nowrap">{ACTION[r.action] ?? r.action}</td><td><span className="mono">{r.target}</span> <span className="muted">{show(r.detail)}</span></td></tr>)}</tbody></table></div> : <div className="card"><Empty title="기록이 없습니다" /></div>}
    {query.hasNextPage && <Button className="fit" busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>더 보기</Button>}</>;
}
