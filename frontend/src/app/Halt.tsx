import { OctagonX } from "lucide-react";
import { useState } from "react";
import { useHalt, useHaltActions } from "../shared/control";
import { dateTime } from "../shared/format";
import { useCan } from "../shared/session";
import { ask, Button, Field, Modal } from "../shared/ui";

/** 모든 에이전트를 한 번에 세우는 버튼. 이미 멈췄거나 권한이 없으면 보이지 않는다. */
export function HaltButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false), halted = useHalt(), can = useCan("operator");
  if (!can || halted) return null;
  return <><Button variant="danger" className={className} icon={<OctagonX size={16} />} onClick={() => setOpen(true)}>전체 멈춤</Button>{open && <HaltDialog onClose={() => setOpen(false)} />}</>;
}

function HaltDialog({ onClose }: { onClose: () => void }) {
  const [reason, setReason] = useState(""), { halt } = useHaltActions();
  return <Modal title="모든 에이전트를 멈출까요?" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="danger" type="submit" form="halt-form" busy={halt.isPending}>전체 멈춤</Button></>}>
    <form id="halt-form" className="stack" onSubmit={(e) => { e.preventDefault(); halt.mutate(reason, { onSuccess: onClose }); }}>
      <p>진행 중인 업무가 바로 멈추고, 관리자가 풀 때까지 새 일과 예약된 일이 시작되지 않습니다. 끝난 단계의 결과는 남습니다. 이전 버전에서 돌리는 일은 멈추지 않습니다.</p>
      <Field label="이유" hint="감사 기록에 남습니다. 비워도 됩니다">{(id) => <input id={id} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></form></Modal>;
}

export function HaltBanner() {
  const halted = useHalt(), can = useCan("admin"), { release } = useHaltActions();
  if (!halted) return null;
  const confirm = async () => { if (await ask({ title: "멈춤을 풀까요?", text: "새 일과 예약된 일을 다시 받습니다. 멈춘 업무는 저절로 이어지지 않습니다.", confirm: "멈춤 풀기" })) release.mutate(); };
  return <div className="halt-banner" role="alert"><OctagonX size={20} aria-hidden /><p className="grow"><b>전체 멈춤 중입니다.</b> {halted.by}, {dateTime(halted.at)}{halted.reason && `. 이유: ${halted.reason}`}</p>
    {can ? <Button small busy={release.isPending} onClick={confirm}>멈춤 풀기</Button> : <small>관리자가 풀 수 있습니다</small>}</div>;
}
