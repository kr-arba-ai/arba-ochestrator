import { expect, it } from "vitest";
import { AgentWithHealth } from "../../shared/types";
import { buildOrg, leadCandidates } from "./org";

const agent = (id: string, team: string, job: string, ok = true, enabled = true) => ({ id, team, job, enabled, name: id, label: id, kind: "local", role: "", config: {}, look: {}, health: { ok, detail: "" } }) as AgentWithHealth;
const preset = (id: string, team: string) => ({ id, name: id, team, does: "", role: "" });
const kinds = { teams: ["총괄", "개발팀", "품질팀"], team_notes: {}, presets: [preset("coder", "개발팀"), preset("reviewer", "품질팀"), preset("supervisor", "총괄")] };

it("직무로 묶고 일할 수 있는 사람을 앞에 둔다", () => {
  const org = buildOrg([agent("off", "개발팀", "coder", false), agent("on", "개발팀", "coder"), agent("boss", "총괄", "supervisor"), agent("free", "개발팀", "")], kinds, "boss");
  expect(org.lead?.id).toBe("boss");
  expect(org.teams.map((t) => [t.name, t.online, t.size])).toEqual([["개발팀", 2, 3], ["품질팀", 0, 0]]);
  expect(org.teams[0].positions.map((p) => p.members.map((m) => m.id))).toEqual([["on", "off"], ["free"]]);
  expect(org.teams[1].positions).toMatchObject([{ id: "reviewer", members: [] }]);
});
it("다른 팀으로 옮긴 직무는 빈 자리로 세지 않는다", () => {
  const org = buildOrg([agent("r", "개발팀", "reviewer")], kinds, "없음");
  expect(org.lead).toBeNull();
  expect(org.teams.map((t) => t.name)).toEqual(["개발팀"]);
});
it("모든 구성원이 한 번은 나온다", () => {
  const all = [agent("a", "개발팀", "custom"), agent("b", "새 팀", ""), agent("c", "총괄", "supervisor"), agent("d", "총괄", "")], org = buildOrg(all, kinds, "c");
  expect([org.lead!, ...org.standby, ...org.teams.flatMap((t) => t.positions.flatMap((p) => p.members))].map((x) => x.id).sort()).toEqual(["a", "b", "c", "d"]);
});
it("감독 후보는 연결된 감독 역할이 먼저다", () => {
  expect(leadCandidates([agent("x", "개발팀", ""), agent("off", "총괄", "supervisor", false), agent("on", "총괄", "supervisor"), agent("rest", "총괄", "supervisor", true, false)]).map((a) => a.id)).toEqual(["on", "x", "off"]);
});
