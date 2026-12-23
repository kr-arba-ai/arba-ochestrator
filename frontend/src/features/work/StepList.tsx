import { ChevronDown } from "lucide-react";
import { copyText } from "../../shared/copy";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { between } from "../../shared/format";
import { useAgentName, useApprovals } from "../../shared/queries";
import { Step } from "../../shared/types";
import { Button, RichText, StepBadge, toast } from "../../shared/ui";

/** 긴 결과는 접어 두고, 필요할 때 전부 편다. */
export function Result({ text, limit = 340 }: { text: string; limit?: number }) {
  const box = useRef<HTMLDivElement>(null), [open, setOpen] = useState(false), [long, setLong] = useState(false);
  useLayoutEffect(() => { setLong((box.current?.scrollHeight ?? 0) > limit + 40); }, [text, limit]);
  return <div className="result"><div ref={box} className={long && !open ? "result-cut" : ""} style={long && !open ? { maxHeight: limit } : undefined}><RichText text={text} /></div>
    <div className="result-act">{long && <Button small variant="quiet" aria-expanded={open} icon={<ChevronDown size={16} style={{ rotate: open ? "180deg" : undefined }} />} onClick={() => setOpen(!open)}>{open ? "접기" : "전부 보기"}</Button>}
      <Button small variant="quiet" onClick={() => copyText(text).then(() => toast("복사했습니다"), () => toast("복사하지 못했습니다", "bad"))}>복사</Button></div></div>;
}

/** 한 사람은 한 번에 한 가지 일만 한다. 담당이 다른 업무에 묶여 있으면 이유와 풀 방법을 알려 준다. */
function QueueReason({ agent }: { agent: string }) {
  const name = useAgentName(), blocked = (useApprovals("pending").data ?? []).some((a) => a.kind === "tool" && a.worker_id === agent);
  return <p className="note">{blocked ? <>{name(agent)} 담당이 다른 업무에서 결재를 기다리고 있습니다. 처리하면 이 일을 시작합니다. <Link to="/approvals">결재하러 가기</Link></> : <>{name(agent)} 담당이 다른 일을 하고 있습니다. 끝나면 바로 시작합니다.</>}</p>;
}

/** 단계별 담당, 지시, 결과. */
export function StepList({ steps, selected, onSelect }: { steps: Step[]; selected?: string; onSelect?: (id: string) => void }) {
  const name = useAgentName();
  return <ol className="steps">{steps.map((s) => (
    <li key={s.id} className={`step ${s.status} ${s.id === selected ? "on" : ""}`} id={`step-${s.id}`}>
      <div className="step-head">{onSelect ? <button type="button" onClick={() => onSelect(s.id)}>{name(s.agent)}</button> : <b>{name(s.agent)}</b>}
        <StepBadge status={s.status} />{s.started_at && <small className="num">{between(s.started_at, s.finished_at)}</small>}{s.attempt > 1 && <small>{s.attempt}번째 시도</small>}</div>
      {s.instruction && <p className="step-task">{s.instruction}</p>}
      {s.status === "queued" && <QueueReason agent={s.agent} />}
      {s.error && <p className="note bad">{s.error}</p>}
      {s.result && <Result text={s.result} />}
    </li>))}</ol>;
}
