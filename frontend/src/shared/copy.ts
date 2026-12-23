/** 글을 복사한다. 테일스케일처럼 http 로 들어오면 브라우저가 clipboard 를 막으므로 예전 방식으로 복사한다. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const box = document.createElement("textarea");
  box.value = text;
  box.style.cssText = "position:fixed;opacity:0";
  (document.querySelector("dialog[open]") ?? document.body).append(box);
  box.select();
  const copied = document.execCommand("copy");
  box.remove();
  if (!copied) throw new Error("복사하지 못했습니다");
}
