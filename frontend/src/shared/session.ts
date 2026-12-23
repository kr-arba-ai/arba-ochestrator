import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { Role, Session } from "./types";

const RANK: Record<Role, number> = { viewer: 0, operator: 1, admin: 2 };
export const ROLE_LABEL: Record<Role, string> = { viewer: "보기", operator: "업무 지시·결재", admin: "관리자" };

export const useSession = () => useQuery({ queryKey: ["session"], queryFn: () => api.get<Session>("/session"), staleTime: Infinity, retry: 1 });
/** 이 사람이 role 이상의 일을 할 수 있는가. 서버도 똑같이 검사한다(여기는 버튼을 숨기는 용도). */
export function useCan(role: Role): boolean {
  const user = useSession().data?.user;
  return !!user && RANK[user.role] >= RANK[role];
}
