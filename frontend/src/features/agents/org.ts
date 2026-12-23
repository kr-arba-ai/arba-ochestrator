import { AgentKinds, AgentWithHealth, Preset } from "../../shared/types";

// 명단을 감독 → 팀 → 직무 → 구성원으로 묶는다. 화면 없이 시험할 수 있게 계산만 둔다.

export interface Position { id: string; name: string; does: string; members: AgentWithHealth[]; preset?: Preset }
export interface Team { name: string; note: string; positions: Position[]; size: number; online: number }
export interface Org { lead: AgentWithHealth | null; standby: AgentWithHealth[]; teams: Team[] }

export const HEAD_TEAM = "총괄";
export const usable = (a: AgentWithHealth) => a.enabled && a.health.ok;
/** 지금 일할 수 있는 사람을 앞에 둔다. */
const readyFirst = (list: AgentWithHealth[]) => [...list].sort((a, b) => Number(usable(b)) - Number(usable(a)));

export function buildOrg(agents: AgentWithHealth[], kinds: Pick<AgentKinds, "presets" | "teams" | "team_notes">, planner: string): Org {
  const lead = agents.find((a) => a.id === planner) ?? null, taken = new Set(agents.map((a) => a.job));
  const names = [...new Set([...kinds.teams, ...agents.map((a) => a.team)])].filter((t) => t !== HEAD_TEAM);
  const teams = names.map((name): Team => {
    const members = agents.filter((a) => a.team === name), of = (job: string) => readyFirst(members.filter((a) => a.job === job));
    const positions: Position[] = kinds.presets
      .map((preset) => ({ id: preset.id, name: preset.name, does: preset.does, preset, members: of(preset.id) }))
      // 아무도 맡지 않은 직무는 원래 속한 팀에 빈 자리로 보여 준다
      .filter((p) => p.members.length || (p.preset.team === name && !taken.has(p.id)));
    if (of("custom").length) positions.push({ id: "custom", name: "직접 정한 역할", does: "구성원마다 역할이 다르다", members: of("custom") });
    if (of("").length) positions.push({ id: "", name: "범용", does: "역할 없이 시킨 일을 그대로 한다", members: of("") });
    return { name, note: kinds.team_notes[name] ?? "", positions, size: members.length, online: members.filter(usable).length };
  });
  return { lead, standby: readyFirst(agents.filter((a) => a.team === HEAD_TEAM && a.id !== planner)), teams: teams.filter((t) => t.positions.length) };
}

/** 감독으로 쓰기 좋은 순서: 연결된 사람, 감독 역할이 있는 사람, 총괄 소속. */
export function leadCandidates(agents: AgentWithHealth[]): AgentWithHealth[] {
  const score = (a: AgentWithHealth) => (usable(a) ? 4 : 0) + (a.job === "supervisor" ? 2 : 0) + (a.team === HEAD_TEAM ? 1 : 0);
  return agents.filter((a) => a.enabled).sort((a, b) => score(b) - score(a));
}

/** 연결 안 된 까닭을 짧게. */
export function offReason(a: AgentWithHealth): string {
  if (!a.enabled) return "쉬게 해 둠";
  if (a.hold_reason) return "자동 정지";
  if (a.health.detail.includes("_API_KEY")) return "API 키 없음";
  return a.kind === "local" ? "로컬 모델 꺼짐" : "연결 안 됨";
}
