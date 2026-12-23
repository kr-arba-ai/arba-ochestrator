import { expect, it } from "vitest";
import { withLabels } from "./queries";

it("이름이 같은 구성원을 구별해 준다", () => {
  const a = (id: string, name: string, kind: string) => ({ id, name, kind });
  expect(withLabels([a("1", "코더", "local"), a("2", "코더", "claude_cli"), a("3", "질답", "local"), a("4", "글", "local"), a("5", "글", "local")]).map((x) => x.label)).toEqual(["코더 · 로컬", "코더 · Claude", "질답", "글 · 로컬 1", "글 · 로컬 2"]);
});
