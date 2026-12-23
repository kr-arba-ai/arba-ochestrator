import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { Halt } from "./types";
import { toast, toastError } from "./ui";

/** 전체 멈춤 상태. 다른 사람이 누른 것도 곧 보이게 자주 확인한다. */
export const useHalt = () => useQuery({ queryKey: ["control"], queryFn: () => api.get<{ halt: Halt | null }>("/control"), refetchInterval: 15_000 }).data?.halt ?? null;

export function useHaltActions() {
  const client = useQueryClient(), refresh = () => { for (const key of ["control", "runs", "run", "approvals"]) client.invalidateQueries({ queryKey: [key] }); };
  const halt = useMutation({ mutationFn: (reason: string) => api.post<{ stopped: number }>("/control/halt", { reason }), onSuccess: ({ stopped }) => { toast(stopped ? `업무 ${stopped}건을 멈췄습니다` : "새 일을 받지 않도록 막았습니다"); refresh(); }, onError: toastError });
  const release = useMutation({ mutationFn: () => api.post("/control/release"), onSuccess: () => { toast("멈춤을 풀었습니다. 멈춘 업무는 '이어서 하기'로 다시 시작해 주세요"); refresh(); }, onError: toastError });
  return { halt, release };
}
