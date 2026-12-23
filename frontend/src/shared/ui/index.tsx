import { Loader2, X } from "lucide-react";
import { ButtonHTMLAttributes, ReactNode, useEffect, useId, useRef, useState } from "react";
import { create } from "zustand";
import { ApiError } from "../api";
import { RUN_LABEL, STEP_LABEL, Tone } from "../format";
import { RunStatus, StepStatus } from "../types";

export { RichText } from "./RichText";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: "primary" | "plain" | "quiet" | "danger" | "good"; busy?: boolean; icon?: ReactNode; small?: boolean }
export function Button({ variant = "plain", busy, icon, small, children, className = "", disabled, ...rest }: ButtonProps) {
  return <button type="button" {...rest} disabled={disabled || busy} className={`button ${variant} ${small ? "small" : ""} ${children ? "" : "icon-only"} ${className}`}>
    {busy ? <Loader2 className="spin" size={16} aria-hidden /> : icon}{children}
  </button>;
}

export const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`badge ${tone}`}><i aria-hidden />{children}</span>;
export const RunBadge = ({ status }: { status: RunStatus }) => <Badge tone={RUN_LABEL[status][1]}>{RUN_LABEL[status][0]}</Badge>;
export const StepBadge = ({ status }: { status: StepStatus }) => <Badge tone={STEP_LABEL[status][1]}>{STEP_LABEL[status][0]}</Badge>;

/** 이름표가 달린 입력칸. children 에 id 를 넘겨 label 과 잇는다. */
export function Field({ label, hint, error, children, wide }: { label: string; hint?: ReactNode; error?: string; wide?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className={`field ${wide ? "wide" : ""}`}><label htmlFor={id}>{label}</label>{children(id)}{error ? <p className="field-error" role="alert">{error}</p> : hint && <p className="hint">{hint}</p>}</div>;
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: string; disabled?: boolean }) {
  return <label className="switch"><input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span className="track" aria-hidden />
    <span><b>{label}</b>{hint && <small>{hint}</small>}</span></label>;
}

export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: [T, ReactNode][]; onChange: (v: T) => void; label: string }) {
  return <div className="segments" role="group" aria-label={label}>{options.map(([v, text]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}</div>;
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={`modal ${wide ? "wide" : ""}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <header><h2>{title}</h2><Button variant="quiet" aria-label="닫기" icon={<X size={18} />} onClick={onClose} /></header>
    <div className="modal-body">{children}</div>
    {footer && <footer>{footer}</footer>}
  </dialog>;
}

export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><b>{title}</b>{children && <p>{children}</p>}{action}</div>;
export const Loading = ({ label = "불러오는 중" }: { label?: string }) => <div className="loading" role="status"><Loader2 className="spin" size={18} aria-hidden />{label}</div>;

/** 조회 결과의 불러오는 중·오류를 한 가지 모양으로 처리한다. */
export function Loaded<T>({ query, children }: { query: { data: T | undefined; error: unknown; isPending: boolean; refetch: () => unknown }; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.isPending) return <Loading />;
  return <Empty title="불러오지 못했습니다" action={<Button onClick={() => query.refetch()}>다시 불러오기</Button>}>{errorText(query.error)}</Empty>;
}

export const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "알 수 없는 오류");

export function Page({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return <div className="page"><header className="page-head"><div><h1>{title}</h1>{lead && <p>{lead}</p>}</div>{actions && <div className="actions">{actions}</div>}</header>{children}</div>;
}

// ---- 알림과 확인 ----
interface Toast { id: number; text: string; tone: "good" | "bad" }
interface Ask { title: string; text: string; confirm: string; danger?: boolean; resolve: (yes: boolean) => void }
const useNotices = create<{ toasts: Toast[]; ask: Ask | null }>(() => ({ toasts: [], ask: null }));
let nextToast = 1;

export function toast(text: string, tone: Toast["tone"] = "good") {
  const id = nextToast++;
  useNotices.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone }] }));
  window.setTimeout(() => useNotices.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), tone === "bad" ? 8000 : 4000);
}
export const toastError = (e: unknown) => toast(errorText(e), "bad");
export const ask = (question: Omit<Ask, "resolve">) => new Promise<boolean>((resolve) => useNotices.setState({ ask: { ...question, resolve } }));

export function Notices() {
  const { toasts, ask: question } = useNotices();
  const answer = (yes: boolean) => { question?.resolve(yes); useNotices.setState({ ask: null }); };
  return <>
    <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}</div>
    {question && <Modal title={question.title} onClose={() => answer(false)}
      footer={<><Button onClick={() => answer(false)}>취소</Button><Button variant={question.danger ? "danger" : "primary"} autoFocus onClick={() => answer(true)}>{question.confirm}</Button></>}>
      <p className="ask-text">{question.text}</p></Modal>}
  </>;
}

/** 여러 줄 입력칸. 글이 늘면 높이도 늘어난다. */
export function TextArea({ value, onValue, minRows = 3, maxRows = 14, ...rest }: { value: string; onValue: (v: string) => void; minRows?: number; maxRows?: number } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 22;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, line * minRows + 18), line * maxRows + 18)}px`;
  }, [value, minRows, maxRows]);
  return <textarea ref={ref} rows={1} value={value} onChange={(e) => onValue(e.target.value)} {...rest} />;
}

export function useNow(everyMs = 30_000) {
  const [now, set] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => set(Date.now()), everyMs); return () => window.clearInterval(t); }, [everyMs]);
  return now;
}

export function useMedia(query: string) {
  const [match, set] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query), on = () => set(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return match;
}
