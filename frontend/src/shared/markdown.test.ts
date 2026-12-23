import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "./markdown";

describe("마크다운", () => {
  it("제목, 목록, 표, 코드를 나눈다", () => {
    const blocks = parseMarkdown("# 휴가 규정\n\n1. 연차 **15일**\n2. 반차\n   설명\n\n| 항목 | 일수 |\n|---|---|\n| 연차 | 15 |\n\n```py\nprint(1)\n```");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "list", "table", "code"]);
    expect(blocks[3]).toEqual({ type: "code", language: "py", text: "print(1)" });
  });
  it("문단의 줄바꿈을 그대로 둔다", () => {
    expect(parseMarkdown("첫 줄\n둘째 줄")).toMatchObject([{ type: "paragraph", lines: [[{ text: "첫 줄" }], [{ text: "둘째 줄" }]] }]);
  });
  it("닫히지 않은 코드 블록과 이상한 입력에도 끝난다", () => {
    for (const text of ["```\n끝없음", "|", "- ", ">", "***", "#", "| a |\n|", "    ", "1."]) expect(() => parseMarkdown(text)).not.toThrow();
  });
  it("http 주소만 링크로 만든다", () => {
    expect(parseInline("[a](javascript:alert(1)) [b](https://x.io/1)").filter((i) => i.type === "link")).toEqual([{ type: "link", text: "b", href: "https://x.io/1" }]);
  });
});
