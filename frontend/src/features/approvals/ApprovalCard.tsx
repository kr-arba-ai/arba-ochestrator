import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../shared/api";
import { ago, firstLine } from "../../shared/format";
import { useAgentName } from "../../shared/queries";
import { useCan } from "../../shared/session";
import { Approval } from "../../shared/types";
import { Button, toast, toastError } from "../../shared/ui";

/** 결재 요청 하나. 결재함, 사무실 패널, 업무 상세에서 같이 쓴다. */
export function ApprovalCard({ item, showTask = true }: { item: Approval; showTask?: boolean }) {
  const name = useAgentName(), can = useCan("operator"), client = useQueryClient(), [comment, setComment] = useState(""), [remember, setRemember] = useState(false);
  const decide = useMutation({
    mutationFn: (approved: boolean) => api.post(`/approvals/${item.id}/decision`, { approved, comment, remember: approved && remember }),
    onSuccess: (_, approved) => { toast(approved ? "승인했습니다" : "반려했습니다"); for (const key of ["approvals", "run", "runs"]) client.invalidateQueries({ queryKey: [key] }); },
    onError: toastError,
  });
  return <article className="approval">
    <header><div className="grow"><h3>{item.kind === "tool" ? `도구 사용: ${item.title}` : item.title}</h3>
      <small>{name(item.worker_id)} · {item.kind === "tool" ? "실행 직전" : "단계 시작 전"} · {ago(item.requested_at)}</small></div></header>
    {item.detail && <pre className="code" tabIndex={0}>{item.detail}</pre>}
    {showTask && item.goal && <Link className="approval-task clip" to={`/work/${item.task_id}`}>{firstLine(item.goal, 90)}</Link>}
    {can && <div className="approval-act">
      <input aria-label="의견(선택)" placeholder="의견을 남기면 결재 기록에 함께 저장됩니다" value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} />
      {item.kind === "tool" && <label className="approval-keep"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>이 업무에서 {item.repeat && item.repeat !== item.detail ? <><code>{item.repeat}</code> 실행은 값이 달라도</> : "똑같은 요청은"} 다시 묻지 않기</span></label>}
      <Button variant="danger" disabled={decide.isPending} onClick={() => decide.mutate(false)}>반려</Button><Button variant="good" busy={decide.isPending} onClick={() => decide.mutate(true)}>승인</Button></div>}
  </article>;
}
