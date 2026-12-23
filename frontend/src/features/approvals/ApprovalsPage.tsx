import { useState } from "react";
import { Link } from "react-router-dom";
import { dateTime, firstLine, Tone } from "../../shared/format";
import { useAgentName, useApprovals } from "../../shared/queries";
import { Approval } from "../../shared/types";
import { Badge, Empty, Loaded, Page, Segments } from "../../shared/ui";
import { ApprovalCard } from "./ApprovalCard";

const RESULT: Record<Exclude<Approval["status"], "pending">, [string, Tone]> = { approved: ["승인", "good"], rejected: ["반려", "bad"], expired: ["시간 지남", "neutral"] };

export default function ApprovalsPage() {
  const [tab, setTab] = useState<"pending" | "past">("pending"), query = useApprovals(tab === "pending" ? "pending" : ""), name = useAgentName();
  return <Page title="결재" lead="에이전트가 사람의 허락을 기다리는 일입니다. 어떤 도구에 결재가 필요한지는 관리에서 정합니다.">
    <Segments label="보기" value={tab} onChange={setTab} options={[["pending", "대기 중"], ["past", "지난 결재"]]} />
    <Loaded query={query}>{(all) => {
      const list = all.filter((a) => (tab === "pending") === (a.status === "pending"));
      if (!list.length) return <Empty title={tab === "pending" ? "기다리는 결재가 없습니다" : "지난 결재가 없습니다"} />;
      return tab === "pending" ? <div className="stack approvals">{list.map((a) => <ApprovalCard key={a.id} item={a} />)}</div>
        : <div className="card list">{list.map((a) => { const [text, tone] = RESULT[a.status as keyof typeof RESULT]; return <Link key={a.id} to={`/work/${a.task_id}`} className="list-row work-row"><span className="grow"><b className="clip">{a.kind === "tool" ? `도구 사용: ${a.title}` : a.title}</b>
          <small className="clip">{[name(a.worker_id), firstLine(a.goal ?? "", 50), dateTime(a.decided_at), a.decided_by, a.comment].filter(Boolean).join(" · ")}</small></span><Badge tone={tone}>{text}</Badge></Link>; })}</div>;
    }}</Loaded></Page>;
}
