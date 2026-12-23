import { Furniture, Layout } from "../sim/types";
import { Palette } from "./palette";

// 2D 사무실의 바닥과 가구. 위에서 내려다본 모습이고, 움직이지 않으므로 한 번만 그려 두고 다시 쓴다.
export const css = (color: number) => `#${color.toString(16).padStart(6, "0")}`;
export const MARGIN = 0.5;      // 바깥벽이 들어갈 여백
export const SCREEN_Y = -0.2;   // 책상 가운데에서 모니터까지의 거리
type Ctx = CanvasRenderingContext2D;

export function box(c: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string) {
  c.fillStyle = fill; c.beginPath(); c.roundRect(x - w / 2, y - h / 2, w, h, r); c.fill();
}
export function dot(c: Ctx, x: number, y: number, r: number, fill: string) {
  c.fillStyle = fill; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
}

/** scale 은 1칸(1m)의 픽셀 수. */
export function drawOffice(layout: Layout, p: Palette, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas"), c = canvas.getContext("2d")!, { width: w, depth: d } = layout;
  canvas.width = Math.ceil((w + MARGIN * 2) * scale); canvas.height = Math.ceil((d + MARGIN * 2) * scale);
  c.scale(scale, scale); c.translate(MARGIN, MARGIN);
  building(c, w, d, p);
  // 깔개, 가구, 칸막이 순서로 쌓는다
  const order = (f: Furniture) => (f.type === "rug" ? 0 : f.type === "partition" ? 2 : 1);
  for (const f of [...layout.furniture].sort((a, b) => order(a) - order(b))) {
    c.save(); c.translate(f.x, f.z); c.rotate(-f.rot);
    if (order(f) === 1 && !["chair", "stool", "whiteboard"].includes(f.type)) box(c, 0.05, 0.08, f.w, f.d, 0.1, "rgba(0,0,0,.12)");
    furniture(c, f, p);
    c.restore();
  }
  names(c, layout, p);
  return canvas;
}

function building(c: Ctx, w: number, d: number, p: Palette) {
  box(c, w / 2, d / 2, w + 0.6, d + 0.6, 0.15, css(p.wallTop));
  c.fillStyle = css(p.floor); c.fillRect(0, 0, w, d);
  c.strokeStyle = p.floorLine; c.lineWidth = 0.03; c.beginPath();
  for (let y = 0, row = 0; y < d; y += 0.8, row++) {
    c.moveTo(0, y); c.lineTo(w, y);
    for (let x = (row * 1.3) % 3; x < w; x += 3) { c.moveTo(x, y); c.lineTo(x, Math.min(d, y + 0.8)); }
  }
  c.stroke();
  const windows = Math.round(d / 2.6), step = d / windows;
  for (let i = 0; i < windows; i++) box(c, -0.15, (i + 0.5) * step, 0.14, step - 0.5, 0.04, css(p.window));
}

function names(c: Ctx, layout: Layout, p: Palette) {
  c.fillStyle = p.decal; c.textAlign = "center"; c.textBaseline = "middle"; c.font = `700 0.62px "Pretendard Variable", "Malgun Gothic", sans-serif`;
  for (const z of layout.zones) {
    const y = z.id.startsWith("team:") ? z.z + 2.4 : z.id === "lounge" ? z.z + 3.4 : z.id === "approval" ? z.z - 2.2 : 5.45;
    c.fillText(z.label, z.x, y);
  }
}

/** 가운데가 (0, 0), 앞면이 아래쪽인 가구 하나. */
function furniture(c: Ctx, f: Furniture, p: Palette) {
  const { w, d } = f, wood = css(p.wood), dark = css(p.dark), metal = css(p.metal), white = css(p.white), books = ["#3f72af", "#c8553d", "#d9c79a", "#4f8a5b", "#5d6b7a", "#8a5a9e"];
  switch (f.type) {
    case "rug": return box(c, 0, 0, w, d, 0.25, css(p.rugs[(f.tint ?? "lounge") as keyof Palette["rugs"]] ?? p.rugs.lounge));
    case "partition": return box(c, 0, 0, w, 0.12, 0.05, css(p.glass));
    case "whiteboard": box(c, 0, 0, w, 0.16, 0.04, metal); return box(c, 0, 0.03, w - 0.12, 0.09, 0.02, white);
    case "desk": case "leadDesk": {
      const side = f.type === "leadDesk" ? -1 : 1;   // 감독 자리는 벽을 등지고 앉는다
      box(c, 0, 0, w, d, 0.07, f.type === "desk" ? white : wood);
      box(c, 0, SCREEN_Y * side, 0.86, 0.14, 0.04, dark); box(c, 0, 0.12 * side, 0.46, 0.15, 0.03, metal); box(c, 0.36, 0.13 * side, 0.08, 0.12, 0.04, metal);
      return dot(c, -0.6, 0.12 * side, 0.06, books[Math.abs(Math.round(f.x * 7)) % books.length]);
    }
    case "bossDesk": box(c, 0, 0, w, d, 0.08, css(p.woodDark)); box(c, 0.35, 0.05, 0.38, 0.5, 0.02, white); return dot(c, -0.35, 0.1, 0.09, "#b3322b");
    case "chair": box(c, 0, 0.03, 0.46, 0.44, 0.12, css(p.chair)); return box(c, 0, -0.22, 0.46, 0.1, 0.05, dark);
    case "stool": return dot(c, 0, 0, 0.2, css(p.woodDark));
    case "meetingTable": return box(c, 0, 0, w, d, 0.3, wood);
    case "cafeTable": return dot(c, 0, 0, w / 2, f.tint ? wood : white);
    case "coffeeTable": return box(c, 0, 0, w, d, 0.12, wood);
    case "sofa":
      box(c, 0, 0, w, d, 0.16, css(p.sofa));
      for (const x of [-1, 1]) box(c, x * (w / 4 - 0.07), 0.08, w / 2 - 0.24, d - 0.32, 0.08, "rgba(255,255,255,.16)");
      return;
    case "coffeeBar":
      box(c, 0, 0, w, d, 0.06, wood); box(c, -0.9, -0.05, 0.56, 0.42, 0.05, dark); box(c, 0.3, -0.05, 0.4, 0.36, 0.05, metal);
      for (let i = 0; i < 4; i++) dot(c, 1.1 + i * 0.18, 0.1, 0.06, white);
      return;
    case "shelf":
      box(c, 0, 0, w, d, 0.03, css(p.woodDark));
      for (let x = -w / 2 + 0.08, i = 0; x < w / 2 - 0.14; i++) { const t = 0.08 + ((i * 37) % 5) * 0.015; box(c, x + t / 2, 0.02, t - 0.015, d - 0.14, 0.01, books[(i * 5) % books.length]); x += t; }
      return;
    case "plant":
      dot(c, 0, 0, 0.24, css(p.pot));
      for (let i = 0; i < 6; i++) dot(c, Math.cos(i * 1.05) * 0.17, Math.sin(i * 1.05) * 0.17, 0.14, css(p.plant));
      return dot(c, -0.04, -0.05, 0.1, "rgba(255,255,255,.18)");
    case "pingpong":
      box(c, 0, 0, w, d, 0.04, "#2f6f5e"); c.strokeStyle = white; c.lineWidth = 0.04; c.strokeRect(-w / 2 + 0.06, -d / 2 + 0.06, w - 0.12, d - 0.12);
      return box(c, 0, 0, 0.05, d + 0.16, 0.02, white);
    case "cooler": box(c, 0, 0, w, d, 0.08, white); return dot(c, 0, 0, 0.15, css(p.window));
    case "printer": box(c, 0, 0, w, d, 0.07, metal); return box(c, 0, 0.1, w - 0.3, d - 0.35, 0.02, white);
    case "fridge": box(c, 0, 0, w, d, 0.07, metal); return box(c, 0, d / 2 - 0.05, w - 0.12, 0.05, 0.02, white);
    case "lamp": dot(c, 0, 0, 0.42, "rgba(255,207,135,.25)"); return dot(c, 0, 0, 0.18, css(p.lamp));
  }
}
