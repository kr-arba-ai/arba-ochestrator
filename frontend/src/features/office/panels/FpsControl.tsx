import { useEffect, useRef, useState } from "react";
import { Button, Segments } from "../../../shared/ui";
import { FPS_CHOICES } from "../scene/pace";

/** 누르면 고를 수 있는 프레임이 열린다. */
export function FpsControl({ fps, onChange }: { fps: number; onChange: (fps: number) => void }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div className="fps" ref={box}>
    <Button small className="dimension" aria-expanded={open} aria-label={`프레임 조절, 지금 ${fps}`} title="프레임 조절" onClick={() => setOpen(!open)}>{fps}<small>fps</small></Button>
    {open && <div className="fps-box"><Segments label="1초에 그리는 횟수" value={String(fps)} options={FPS_CHOICES.map((n) => [String(n), n])} onChange={(n) => { onChange(Number(n)); setOpen(false); }} />
      <span className="fps-ends"><small>가볍게</small><small>부드럽게</small></span></div>}
  </div>;
}
