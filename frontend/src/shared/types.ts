// 서버가 주는 자료의 모양. backend/agent_office/api 와 짝이 맞아야 한다.
export type RunStatus = "running" | "waiting_approval" | "done" | "failed" | "cancelled" | "paused" | "interrupted";
export type StepStatus = "pending" | "waiting_approval" | "queued" | "running" | "done" | "failed" | "cancelled" | "skipped" | "interrupted";
export type Role = "viewer" | "operator" | "admin";

/** 이벤트의 data 는 종류마다 모양이 달라서 느슨하게 둔다(종류는 docs/ARCHITECTURE.md 참고). */
export interface OfficeEvent { id: number; task_id: string; agent: string; kind: string; data: Record<string, any>; ts: string }

export interface User { id: number; login: string; name: string; role: Role; active?: boolean; created_at?: string }
export interface Session { mode: "local" | "password"; user: User | null; needs_setup: boolean }

export interface Look { shirt?: string; hair?: string; skin?: string; style?: string }
export interface Health { ok: boolean; detail: string }
export interface Agent { id: string; kind: string; name: string; role: string; enabled: boolean; config: Record<string, string>; team: string; look: Look;
  /** 직무: 역할 틀의 id. 역할이 비었으면 "", 틀에 없는 역할이면 "custom". */
  job: string;
  /** 책임자, 월 한도(달러, 0은 제한 없음), 자동으로 멈춘 까닭(비어 있으면 정상). */
  owner: string; monthly_usd: number; hold_reason: string }
/** label 은 이름이 같은 구성원끼리 구별되게 만든 표시 이름(queries.ts 에서 붙인다). */
export interface AgentWithHealth extends Agent { health: Health; label: string }
export interface AgentStats { worker_id: string; name?: string; calls: number; ok: number; cost_usd: number; tokens_in: number; tokens_out: number; median_ms: number | null; last_at: string; month_cost_usd?: number; monthly_usd?: number }
export interface AgentDetail extends AgentWithHealth {
  stats: AgentStats | null;
  recent: { id: number; task_id: string; goal: string | null; model: string; answer: string; duration_ms: number; ok: boolean; error: string | null; cost_usd: number | null; ts: string }[];
}
/** old: 이전 세대 모델. efforts 가 null 이면 종류의 기본 선택지를 쓰고, 빈 목록이면 고를 수 없는 모델이다. */
export interface ModelOption { id: string; name: string; old: boolean; efforts: string[] | null }
export interface AgentKind { label: string; group: "cli" | "api" | "local"; defaults: Record<string, string>; models: ModelOption[]; efforts: string[] }
export interface AgentKinds { kinds: Record<string, AgentKind>; presets: Preset[]; teams: string[]; team_notes: Record<string, string> }
export interface Preset { id: string; name: string; team: string; does: string; role: string }

export interface Verify { argv: string[]; regex: string; timeout: number }
export interface StepSpec {
  id: string; agent: string; instruction: string; after: string[]; touches: string[];
  readonly: boolean; approval: boolean; max_retries: number; verify: Verify | null;
}
export interface Step extends StepSpec { status: StepStatus; attempt: number; result: string; error: string; started_at: string | null; finished_at: string | null }

export interface RunSummary {
  id: string; goal: string; status: RunStatus; created_at: string; finished_at: string | null; requested_by: string | null; continue_from: string | null;
  error: string; managed: boolean; agents: string[]; cost_usd: number | null; steps_total: number; steps_done: number;
}
export interface Call { id: number; worker_id: string; kind: string; model: string; tokens_in: number | null; tokens_out: number | null; cost_usd: number | null; duration_ms: number; ok: boolean; error: string | null; ts: string }
export interface CallDetail extends Call { prompt: string; answer: string }
export interface RunDetail extends RunSummary { steps: Step[]; approvals: Approval[]; calls: Call[] }
export interface RunFile { path: string; size: number; modified: number; system: boolean }
export interface FileText { path: string; text: string; binary: boolean; truncated: boolean }

export interface Approval {
  id: string; task_id: string; step_id: string; worker_id: string; kind: "step" | "tool"; title: string; detail: string;
  status: "pending" | "approved" | "rejected" | "expired"; requested_by: string; requested_at: string;
  decided_by: string | null; decided_at: string | null; comment: string; goal: string | null;
  /** '다시 묻지 않기' 를 고르면 허용되는 범위. 명령이면 돌리는 프로그램까지, 나머지는 내용 전체. */
  repeat: string;
}
export interface Draft { id: string; title: string; goal: string; steps: StepSpec[]; layout: Record<string, { x: number; y: number }>; updated_by: string; updated_at: string }

/** days 는 월요일이 0. */
export interface Schedule { id: string; name: string; goal: string; steps: StepSpec[]; days: number[]; at_time: string; enabled: boolean; created_by: string; last_date: string | null; last_task_id: string; last_error: string }
export interface Halt { by: string; reason: string; at: string }

export interface OfficeSnapshot { cursor: number; workers: AgentWithHealth[]; active: RunSummary[]; latest: RunSummary | null; events: OfficeEvent[]; pending_approvals: number }

export interface KnowledgeDoc { id: number; source: string; path: string; title: string; ts: string; chars: number; chunks: number }
export interface KnowledgeHit { doc_id: number; text: string; title: string; source: string; path: string; via: string[]; relevant: boolean }
