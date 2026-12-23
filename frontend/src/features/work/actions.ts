import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api";
import { useAgents } from "../../shared/queries";
import { RunSummary, StepSpec } from "../../shared/types";
import { ask, toast, toastError } from "../../shared/ui";

export interface Plan { steps: StepSpec[]; by: string }

/** 업무 시작, 중지, 이어하기, 계획 요청. 끝나면 관련 화면을 새로 불러온다. */
export function useWorkActions() {
  const client = useQueryClient(), agents = useAgents();
  const refresh = () => { for (const key of ["runs", "run", "approvals"]) client.invalidateQueries({ queryKey: [key] }); };
  const start = useMutation({
    mutationFn: (body: { goal: string; steps: Partial<StepSpec>[]; continue_from?: string }) => api.post<{ id: string }>("/runs", body),
    onSuccess: refresh, onError: toastError,
  });
  const propose = useMutation({ mutationFn: (body: { goal: string; lead?: string }) => api.post<Plan>("/plans", body), onError: toastError });
  /** 정해 둔 감독이 꺼져 있으면, 이번만 대신할 구성원을 써도 되는지 물어본다. 내용이 다른 곳으로 나갈 수 있어서 몰래 바꾸지 않는다. */
  const requestPlan = async (goal: string): Promise<Plan | null> => {
    const { planner } = await api.get<{ planner: string }>("/admin/rules").catch((e) => { toastError(e); throw e; }), lead = agents.find((a) => a.id === planner);
    if (lead?.enabled && lead.health.ok) return propose.mutateAsync({ goal });
    const ready = agents.filter((a) => a.enabled && a.health.ok), stand = ready.find((a) => a.team === "총괄") ?? ready[0];
    if (!stand) return propose.mutateAsync({ goal });   // 서버가 이유를 알려 준다
    const yes = await ask({ title: "감독이 꺼져 있습니다", text: `계획을 세우기로 한 ${lead?.label ?? "구성원"}에 연결할 수 없습니다.\n이번에는 ${stand.label}에게 계획을 받을까요? 적은 내용이 그쪽 모델로 전달됩니다.`, confirm: "계획 받기" });
    return yes ? propose.mutateAsync({ goal, lead: stand.id }) : null;
  };
  const cancelRun = useMutation({ mutationFn: (id: string) => api.post(`/runs/${id}/cancel`), onSuccess: () => { toast("업무를 중지했습니다"); refresh(); }, onError: toastError });
  const resume = useMutation({ mutationFn: (id: string) => api.post(`/runs/${id}/resume`), onSuccess: () => { toast("이어서 진행합니다"); refresh(); }, onError: toastError });
  const cancel = async (id: string) => {
    if (await ask({ title: "업무를 중지할까요?", text: "작업 중인 단계가 바로 멈춥니다. 끝난 단계의 결과는 남고, 나중에 이어서 할 수 있습니다.", confirm: "중지", danger: true })) cancelRun.mutate(id);
  };
  return { start, propose, requestPlan, cancel, cancelling: cancelRun.isPending, resume };
}

export const isActive = (r: Pick<RunSummary, "status">) => r.status === "running" || r.status === "waiting_approval";
export const canResume = (r: Pick<RunSummary, "status" | "managed">) => r.managed && ["failed", "cancelled", "paused", "interrupted"].includes(r.status);
export const newStep = (agent: string, instruction: string, index: number, after: string[] = []): StepSpec => ({ id: `s${index}`, agent, instruction, after, touches: [], readonly: false, approval: false, max_retries: 2, verify: null });
