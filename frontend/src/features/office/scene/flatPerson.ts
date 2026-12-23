import { Look } from "../../../shared/types";
import { Person } from "../sim/simulation";
import { Prop } from "../sim/types";
import { box, dot } from "./flatFurniture";

// 위에서 내려다본 구성원 한 명. 작은 화면에서도 보이도록 실제 비율보다 크게 그린다.
const SIZE = 1.45, OFFLINE = 0.45;
const PROP_COLOR: Record<Exclude<Prop, null>, string> = { cup: "#ffffff", folder: "#e2b04a", book: "#7a4b8c", can: "#4c8fa8", paddle: "#c23b3b" };

/** 두 손의 위치. 앞쪽이 +y 이다. */
function hands(p: Person, t: number): [[number, number], [number, number]] {
  switch (p.pose) {
    case "walk": { const s = Math.sin(t * 9) * 0.1; return [[-0.25, s], [0.25, -s]]; }
    case "type": return [[-0.12, 0.27 + Math.sin(t * 17) * 0.025], [0.12, 0.27 + Math.sin(t * 19) * 0.025]];
    case "raise": return [[-0.2, 0.15], [0.3, 0.3 + Math.sin(t * 3) * 0.04]];
    case "cheer": { const s = Math.sin(t * 10) * 0.06; return [[-0.36 - s, 0.12], [0.36 + s, 0.12]]; }
    case "slump": return [[-0.16, 0.3], [0.16, 0.3]];
    case "read": case "drink": return [[-0.12, 0.24], [0.14, 0.25]];
    case "talk": return [[-0.24, 0.12 + Math.sin(t * 2.6) * 0.08], [0.22, 0.2]];
    case "play": return [[-0.24, 0.08], [0.26, 0.22 + Math.sin(t * 4.4) * 0.12]];
    case "water": return [[-0.24, 0.02], [0.18, 0.3]];
    default: return [[-0.24, 0.08], [0.24, 0.08]];
  }
}

export function drawPerson(c: CanvasRenderingContext2D, p: Person, look: Required<Look>, online: boolean, ring: string | null, picked: boolean, t: number) {
  c.save();
  c.translate(p.pos.x, p.pos.z);
  if (ring) { c.strokeStyle = ring; c.lineWidth = picked ? 0.1 : 0.07; c.beginPath(); c.arc(0, 0, 0.5, 0, Math.PI * 2); c.stroke(); }
  c.rotate(-p.facing);
  const size = SIZE * (p.pose === "cheer" ? 1 + Math.abs(Math.sin(t * 5)) * 0.12 : 1);
  c.scale(size, size);
  if (!online) c.globalAlpha = OFFLINE;
  dot(c, 0.02, 0.03, 0.27, "rgba(0,0,0,.16)");
  if (p.pose === "walk") for (const x of [-0.09, 0.09]) box(c, x, Math.sin(t * 9) * (x > 0 ? 0.14 : -0.14), 0.1, 0.18, 0.04, "#20262d");
  const [left, right] = hands(p, t);
  box(c, 0, 0, 0.56, 0.32, 0.15, look.shirt);
  for (const [x, y] of [left, right]) dot(c, x, y, 0.065, look.skin);
  if (p.prop) held(c, p.prop, right[0], right[1] + 0.06);
  head(c, look, p.pose === "slump" ? 0.12 : 0.02);
  c.restore();
}

function held(c: CanvasRenderingContext2D, prop: Exclude<Prop, null>, x: number, y: number) {
  if (prop === "folder" || prop === "book") return box(c, 0.02, y + 0.04, 0.26, 0.18, 0.02, PROP_COLOR[prop]);
  dot(c, x, y, prop === "paddle" ? 0.09 : 0.06, PROP_COLOR[prop]);
  if (prop === "cup") dot(c, x, y, 0.04, "#6b4a34");
}

function head(c: CanvasRenderingContext2D, look: Required<Look>, y: number) {
  c.translate(0, y); c.scale(0.86, 0.86); c.translate(0, -y);
  if (look.style === "bob") dot(c, 0, y - 0.02, 0.21, look.hair);
  if (look.style === "bun") dot(c, 0, y - 0.22, 0.09, look.hair);
  if (look.style === "curly") for (let i = 0; i < 7; i++) { const a = Math.PI + (i / 6) * Math.PI; dot(c, Math.cos(a) * 0.15, y + Math.sin(a) * 0.15, 0.075, look.hair); }
  dot(c, 0, y, 0.18, look.skin);
  // 머리카락은 뒤통수와 정수리를 덮고 앞쪽(얼굴)만 남긴다
  c.fillStyle = look.hair; c.beginPath(); c.arc(0, y - 0.01, 0.185, Math.PI * 0.92, Math.PI * 2.08); c.quadraticCurveTo(0, y + 0.13, -0.18, y + 0.035); c.fill();
  if (look.style === "cap") box(c, 0, y + 0.14, 0.24, 0.1, 0.05, look.hair);
}
