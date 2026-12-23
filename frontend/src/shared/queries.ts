import { useQuery } from "@tanstack/react-query";
import { api, query } from "./api";
import { LEAD } from "../features/office/sim/layout";
import { AgentKinds, AgentWithHealth, Approval, OfficeSnapshot, RunDetail, RunSummary } from "./types";

const KIND: Record<string, string> = { claude_cli: "Claude", codex_cli: "Codex", antigravity_cli: "Antigravity", local: "로컬", anthropic_api: "Claude API", openai_api: "GPT", gemini_api: "Gemini", deepseek_api: "DeepSeek" };
/** 이름이 같은 구성원에게는 종류를, 그래도 같으면 번호를 붙인다. */
export function withLabels<T extends { id: string; name: string; kind: string }>(agents: T[]): (T & { label: string })[] {
  const same = (list: string[], x: string) => list.filter((n) => n === x).length > 1;
  const names = agents.map((a) => a.name), first = agents.map((a) => (same(names, a.name) ? `${a.name} · ${KIND[a.kind] ?? a.kind}` : a.name));
  return agents.map((a, i) => ({ ...a, label: same(first, first[i]) ? `${first[i]} ${first.slice(0, i + 1).filter((l) => l === first[i]).length}` : first[i] }));
}
export async function loadOffice(): Promise<OfficeSnapshot> {
  const office = await api.get<OfficeSnapshot>("/office");
  return { ...office, workers: withLabels(office.workers) };
}

// 여러 화면이 함께 쓰는 조회. 이벤트가 오면 live.ts 가 같은 이름(queryKey 첫 칸)을 새로 불러오게 한다.
export const useOffice = () => useQuery({ queryKey: ["office"], queryFn: loadOffice, staleTime: 60_000, refetchInterval: 60_000 });
export const useAgents = (): AgentWithHealth[] => useOffice().data?.workers ?? NONE;
const NONE: AgentWithHealth[] = [];

export const useRuns = (status = "", q = "", limit = 50) => useQuery({ queryKey: ["runs", status, q, limit], queryFn: () => api.get<RunSummary[]>(`/runs${query({ status, q, limit })}`), placeholderData: (old) => old });
export const useRun = (id: string | undefined) => useQuery({ queryKey: ["run", id], queryFn: () => api.get<RunDetail>(`/runs/${id}`), enabled: !!id });
export const useApprovals = (status = "") => useQuery({ queryKey: ["approvals", status], queryFn: () => api.get<Approval[]>(`/approvals${query({ status })}`) });
export const useAgentKinds = () => useQuery({ queryKey: ["agent-kinds"], queryFn: () => api.get<AgentKinds>("/agent-kinds"), staleTime: Infinity });

/** 구성원 id 를 사람이 읽는 이름으로. */
export function useAgentName() {
  const agents = useAgents();
  return (id: string) => (id === LEAD ? "감독" : agents.find((a) => a.id === id)?.label ?? id);
}
