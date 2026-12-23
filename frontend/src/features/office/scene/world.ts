import * as THREE from "three";
import { Furniture, Layout } from "../sim/types";
import { Palette } from "./palette";

// 건물과 가구. 배치(layout.ts)를 그대로 그리기만 한다. 같은 재질은 나눠 쓴다.
export type ScreenState = "off" | "work" | "wait" | "bad" | "good";
const SCREEN: Record<ScreenState, number> = { off: 0, work: 0x4d9bff, wait: 0xffb340, bad: 0xff5b52, good: 0x4fd08a };
const WALL = 2.5;

export class World {
  readonly root = new THREE.Group();
  private screens = new Map<string, THREE.MeshStandardMaterial>();
  private materials = new Map<string, THREE.Material>();
  private textures: THREE.Texture[] = [];
  private board!: THREE.CanvasTexture;
  private boardText = "";
  private ball?: THREE.Mesh;

  constructor(private layout: Layout, private p: Palette) {
    this.building();
    layout.furniture.forEach((f) => this.place(f));
    layout.zones.filter((z) => z.id.startsWith("team:")).forEach((z) => this.floorText(z.label, z.x, z.z + 2.4));
    for (const z of layout.zones) if (!z.id.startsWith("team:")) this.sign(z.id, z.label, z.x, z.z);
  }

  // ---- 재질과 기본 도형 ----
  private mat(color: number, extra: THREE.MeshStandardMaterialParameters = {}) {
    const key = `${color}${JSON.stringify(extra)}`;
    let m = this.materials.get(key);
    if (!m) this.materials.set(key, (m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra })));
    return m;
  }
  private box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, shadow = true) {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y + h / 2, z); o.castShadow = shadow; o.receiveShadow = true; parent.add(o);
    return o;
  }
  private round(parent: THREE.Object3D, top: number, bottom: number, h: number, x: number, y: number, z: number, m: THREE.Material) {
    const o = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, h, 24), m);
    o.position.set(x, y + h / 2, z); o.castShadow = true; o.receiveShadow = true; parent.add(o);
    return o;
  }
  private ball3(parent: THREE.Object3D, r: number, x: number, y: number, z: number, m: THREE.Material) {
    const o = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), m);
    o.position.set(x, y, z); o.castShadow = true; parent.add(o);
    return o;
  }

  // ---- 건물 ----
  private building() {
    const { width: w, depth: d } = this.layout, p = this.p;
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
    const c = canvas.getContext("2d")!;
    c.fillStyle = `#${p.floor.toString(16).padStart(6, "0")}`; c.fillRect(0, 0, 256, 256);
    c.strokeStyle = p.floorLine; c.lineWidth = 2;
    for (let i = 0; i < 4; i++) { c.strokeRect(-2, i * 64, 260, 64); const x = (i * 97) % 256; c.beginPath(); c.moveTo(x, i * 64); c.lineTo(x, i * 64 + 64); c.stroke(); }
    const floor = new THREE.CanvasTexture(canvas);
    floor.wrapS = floor.wrapT = THREE.RepeatWrapping; floor.repeat.set(w / 2.4, d / 2.4); floor.colorSpace = THREE.SRGBColorSpace; floor.anisotropy = 8;
    this.textures.push(floor);
    const ground = new THREE.MeshStandardMaterial({ map: floor, roughness: 0.9 });
    this.materials.set("floor", ground);
    this.box(this.root, w + 0.4, 0.3, d + 0.4, w / 2, -0.3, d / 2, ground, false);

    const wall = this.mat(p.wall), cap = this.mat(p.wallTop), glass = this.mat(p.window, { emissive: p.window, emissiveIntensity: 0.35, roughness: 0.2 });
    // 북쪽 벽은 통벽, 서쪽 벽은 창문이 있는 벽. 남쪽과 동쪽은 안이 보이게 낮은 턱만 둔다.
    this.box(this.root, w + 0.4, WALL, 0.2, w / 2, 0, -0.1, wall); this.box(this.root, w + 0.4, 0.06, 0.24, w / 2, WALL, -0.1, cap);
    this.box(this.root, 0.2, 0.8, d, -0.1, 0, d / 2, wall); this.box(this.root, 0.2, 0.35, d, -0.1, WALL - 0.35, d / 2, wall); this.box(this.root, 0.24, 0.06, d + 0.2, -0.1, WALL, d / 2, cap);
    const windows = Math.round(d / 2.6), step = d / windows;
    for (let i = 0; i < windows; i++) {
      this.box(this.root, 0.06, WALL - 1.15, step - 0.3, -0.12, 0.8, (i + 0.5) * step, glass, false);
      this.box(this.root, 0.2, WALL - 1.15, 0.3, -0.1, 0.8, i * step + (i ? 0 : 0.15), wall);
    }
    this.box(this.root, w + 0.4, 0.22, 0.2, w / 2, 0, d + 0.1, cap); this.box(this.root, 0.2, 0.22, d + 0.4, w + 0.1, 0, d / 2, cap);
  }

  private text(text: string, color: string, size = 96) {
    const canvas = document.createElement("canvas"), c = canvas.getContext("2d")!, font = `700 ${size}px "Pretendard Variable", "Malgun Gothic", sans-serif`;
    c.font = font;
    canvas.width = Math.ceil(c.measureText(text).width) + 20; canvas.height = size * 1.4;
    c.font = font; c.fillStyle = color; c.textBaseline = "middle"; c.fillText(text, 10, canvas.height / 2);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
    this.textures.push(texture);
    const m = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
    this.materials.set(`text:${text}:${this.materials.size}`, m);
    return { m, ratio: canvas.width / canvas.height };
  }
  private floorText(label: string, x: number, z: number) {
    const { m, ratio } = this.text(label, this.p.decal), h = 0.8;
    const o = new THREE.Mesh(new THREE.PlaneGeometry(h * ratio, h), m);
    o.rotation.x = -Math.PI / 2; o.position.set(x, 0.02, z); this.root.add(o);
  }
  /** 북쪽 방은 벽에, 나머지는 바닥에 이름을 쓴다. */
  private sign(id: string, label: string, x: number, z: number) {
    if (id === "lounge" || id === "approval") return this.floorText(label, x, id === "approval" ? z - 2.2 : z + 1.2);
    const { m, ratio } = this.text(label, this.p.decal), h = 0.56;
    const o = new THREE.Mesh(new THREE.PlaneGeometry(h * ratio, h), m);
    o.position.set(x + (id === "meeting" ? -2.5 : id === "library" ? 2.2 : 0), 2.12, 0.02); this.root.add(o);
  }

  // ---- 가구 ----
  private place(f: Furniture) {
    const g = new THREE.Group(), p = this.p;
    g.position.set(f.x, 0, f.z); g.rotation.y = f.rot; this.root.add(g);
    const wood = this.mat(p.wood), dark = this.mat(p.dark), metal = this.mat(p.metal), white = this.mat(p.white);
    switch (f.type) {
      case "desk": case "leadDesk": case "bossDesk": {
        // 앉는 사람은 +z 쪽에서 화면을 본다. 배치에서 rot 을 '앉은 쪽'으로 맞춰 둔다.
        const top = f.type === "desk" ? white : f.type === "bossDesk" ? this.mat(p.woodDark) : wood, lead = f.type === "leadDesk";
        this.box(g, f.w, 0.06, f.d, 0, 0.68, 0, top);
        for (const x of [-1, 1]) this.box(g, 0.06, 0.68, f.d - 0.12, x * (f.w / 2 - 0.08), 0, 0, f.type === "bossDesk" ? top : metal);
        if (f.type === "bossDesk") {
          this.box(g, f.w - 0.2, 0.5, 0.05, 0, 0.16, f.d / 2 - 0.1, top);
          this.box(g, 0.36, 0.06, 0.48, 0.35, 0.74, 0.1, white); this.box(g, 0.34, 0.05, 0.46, 0.37, 0.8, 0.08, white);
          this.round(g, 0.05, 0.08, 0.16, -0.35, 0.74, 0.15, this.mat(0xb3322b)); this.box(g, 0.5, 0.12, 0.05, -0.8, 0.74, 0.35, wood);
          break;
        }
        const s = lead ? -1 : 1;   // 감독 자리는 벽을 등지고 앉는다
        const screen = new THREE.MeshStandardMaterial({ color: p.screenOff, emissive: 0x000000, roughness: 0.4 });
        this.materials.set(`screen:${f.owner}`, screen);
        if (f.owner) this.screens.set(f.owner, screen);
        this.box(g, 0.05, 0.16, 0.05, 0, 0.74, -0.18 * s, dark); this.box(g, 0.78, 0.44, 0.04, 0, 0.86, -0.2 * s, dark);
        this.box(g, 0.72, 0.38, 0.012, 0, 0.89, -0.2 * s + 0.024 * s, screen, false);
        this.box(g, 0.44, 0.02, 0.15, 0, 0.74, 0.16 * s, dark); this.box(g, 0.07, 0.025, 0.11, 0.34, 0.74, 0.17 * s, dark);
        this.round(g, 0.04, 0.035, 0.09, -0.6, 0.74, 0.12 * s, this.mat([0xd9694f, 0x5a8f7b, 0xd9a441][Math.abs(Math.round(f.x * 7)) % 3]));
        break;
      }
      case "chair":
        this.box(g, 0.46, 0.08, 0.44, 0, 0.4, 0, this.mat(p.chair)); this.box(g, 0.44, 0.46, 0.07, 0, 0.5, -0.24, this.mat(p.chair));
        this.round(g, 0.035, 0.035, 0.32, 0, 0.08, 0, metal); this.round(g, 0.24, 0.26, 0.05, 0, 0.03, 0, metal);
        break;
      case "meetingTable": this.box(g, f.w, 0.07, f.d, 0, 0.68, 0, wood); for (const x of [-1.5, 1.5]) this.box(g, 0.12, 0.68, 0.9, x, 0, 0, dark); break;
      case "cafeTable": this.round(g, f.w / 2, f.w / 2, 0.05, 0, 0.7, 0, f.tint ? wood : white); this.round(g, 0.04, 0.04, 0.68, 0, 0.02, 0, metal); this.round(g, 0.24, 0.26, 0.03, 0, 0, 0, metal); break;
      case "stool": this.round(g, 0.2, 0.2, 0.06, 0, 0.44, 0, wood); this.round(g, 0.03, 0.14, 0.44, 0, 0, 0, metal); break;
      case "sofa": {
        const m = this.mat(p.sofa);
        this.box(g, f.w, 0.2, f.d, 0, 0.12, 0, m); this.box(g, f.w, 0.5, 0.22, 0, 0.3, -f.d / 2 + 0.11, m);
        for (const x of [-1, 1]) { this.box(g, 0.18, 0.44, f.d, x * (f.w / 2 - 0.09), 0.12, 0, m); this.box(g, f.w / 2 - 0.22, 0.1, f.d - 0.26, x * (f.w / 4 - 0.09), 0.32, 0.1, m); }
        break;
      }
      case "coffeeBar":
        this.box(g, f.w, 0.86, f.d, 0, 0, 0, white); this.box(g, f.w + 0.08, 0.06, f.d + 0.08, 0, 0.86, 0, wood);
        this.box(g, 0.56, 0.5, 0.42, -0.9, 0.92, -0.05, dark); this.box(g, 0.3, 0.06, 0.1, -0.9, 1.12, 0.2, metal);
        this.box(g, 0.4, 0.32, 0.36, 0.3, 0.92, -0.05, metal); for (let i = 0; i < 4; i++) this.round(g, 0.05, 0.04, 0.09, 1.1 + i * 0.16, 0.92, 0.1, white);
        this.box(g, f.w * 0.75, 0.05, 0.26, 0, 1.6, -0.24, wood); for (let i = 0; i < 7; i++) this.round(g, 0.06, 0.06, 0.18, -1.3 + i * 0.42, 1.65, -0.24, this.mat([0xc8553d, 0x4f8a5b, 0xd19a2a][i % 3]));
        break;
      case "shelf": {
        this.box(g, f.w, 1.9, 0.05, 0, 0, -f.d / 2 + 0.03, wood); for (const x of [-1, 1]) this.box(g, 0.05, 1.9, f.d, x * (f.w / 2), 0, 0, wood);
        const books = [0x3f72af, 0xc8553d, 0xd9c79a, 0x4f8a5b, 0x5d6b7a, 0x8a5a9e];
        for (let r = 0; r < 4; r++) {
          this.box(g, f.w, 0.04, f.d, 0, 0.08 + r * 0.47, 0, wood);
          for (let x = -f.w / 2 + 0.12, i = r * 3; x < f.w / 2 - 0.25; i++) { const w = 0.07 + ((i * 37) % 5) * 0.018, h = 0.26 + ((i * 53) % 4) * 0.03; if (i % 9 !== 7) this.box(g, w - 0.01, h, 0.26, x + w / 2, 0.12 + r * 0.47, 0, this.mat(books[(i * 5) % 6]), false); x += w; }
        }
        break;
      }
      case "plant": {
        this.round(g, 0.22, 0.16, 0.34, 0, 0, 0, this.mat(p.pot)); const leaf = this.mat(p.plant, { flatShading: true });
        for (const [r, x, y, z] of [[0.3, 0, 0.72, 0], [0.22, 0.16, 0.98, 0.06], [0.24, -0.13, 1.06, -0.08], [0.17, 0.03, 1.28, 0]]) this.ball3(g, r, x, y, z, leaf);
        break;
      }
      case "pingpong": {
        const table = this.mat(0x2f6f62); this.box(g, f.w, 0.06, f.d, 0, 0.7, 0, table); this.box(g, 0.02, 0.16, f.d + 0.1, 0, 0.76, 0, white);
        this.box(g, f.w, 0.004, 0.03, 0, 0.761, 0, white, false); for (const x of [-1, 1]) this.box(g, 0.08, 0.7, f.d - 0.3, x * 0.95, 0, 0, dark);
        this.ball = this.ball3(g, 0.04, 0, 1, 0, white); this.ball.visible = false;
        break;
      }
      case "rug": this.box(g, f.w, 0.012, f.d, 0, 0, 0, this.mat(p.rugs[f.tint as keyof Palette["rugs"]] ?? p.rugs.lead, { roughness: 1 }), false); break;
      case "whiteboard": {
        this.box(g, f.w, 1.2, 0.05, 0, 0.85, 0, metal);
        if (f.rot === 0) {
          const canvas = document.createElement("canvas"); canvas.width = 1040; canvas.height = 480;
          this.board = new THREE.CanvasTexture(canvas); this.board.colorSpace = THREE.SRGBColorSpace; this.board.anisotropy = 8; this.textures.push(this.board);
          const m = new THREE.MeshStandardMaterial({ map: this.board, roughness: 0.5 }); this.materials.set("board", m);
          const o = new THREE.Mesh(new THREE.PlaneGeometry(f.w - 0.1, 1.1), m); o.position.set(0, 1.45, 0.03); g.add(o);
          this.setBoard([]);
        } else this.box(g, f.w - 0.1, 1.1, 0.02, 0, 0.9, 0.025, white, false);
        break;
      }
      case "cooler": this.box(g, 0.36, 0.9, 0.36, 0, 0, 0, white); this.round(g, 0.15, 0.15, 0.36, 0, 0.9, 0, this.mat(p.glass, { transparent: true, opacity: 0.75 })); break;
      case "printer": this.box(g, 0.8, 0.5, 0.55, 0, 0, 0, metal); this.box(g, 0.74, 0.3, 0.5, 0, 0.5, 0, white); this.box(g, 0.4, 0.02, 0.3, 0, 0.8, 0.05, white); break;
      case "fridge": this.box(g, 0.82, 1.8, 0.7, 0, 0, 0, metal); this.box(g, 0.03, 0.5, 0.04, 0.3, 0.95, 0.37, dark); break;
      case "lamp": {
        this.round(g, 0.16, 0.18, 0.04, 0, 0, 0, dark); this.round(g, 0.018, 0.018, 1.45, 0, 0.04, 0, dark);
        this.round(g, 0.14, 0.24, 0.28, 0, 1.45, 0, this.mat(p.lamp, { emissive: p.lamp, emissiveIntensity: 0.6 }));
        const light = new THREE.PointLight(p.lamp, p.lampPower, 7, 1.8); light.position.y = 1.5; g.add(light);
        break;
      }
      case "coffeeTable": this.box(g, f.w, 0.06, f.d, 0, 0.32, 0, wood); for (const x of [-1, 1]) this.box(g, 0.05, 0.32, f.d - 0.1, x * (f.w / 2 - 0.08), 0, 0, dark); break;
      case "partition": this.box(g, f.w, 1.15, 0.05, 0, 0.1, 0, this.mat(p.glass, { transparent: true, opacity: 0.32, roughness: 0.15 }), false); this.box(g, f.w, 0.1, 0.09, 0, 0, 0, metal); this.box(g, f.w, 0.04, 0.08, 0, 1.25, 0, metal, false); break;
    }
  }

  // ---- 업무 상태에 따라 바뀌는 것 ----
  setScreen(owner: string, state: ScreenState, t: number) {
    const m = this.screens.get(owner);
    if (!m) return;
    m.emissive.setHex(SCREEN[state]);
    m.emissiveIntensity = state === "off" ? 0 : 0.85 + Math.sin(t * 3 + owner.length) * 0.12;
  }

  setPingpong(playing: boolean, t: number) {
    if (!this.ball) return;
    this.ball.visible = playing;
    const swing = t * 2.2;
    this.ball.position.set(Math.sin(swing) * 1.35, 0.82 + Math.abs(Math.cos(swing * 2)) * 0.32, Math.sin(t * 0.9) * 0.35);
  }

  /** 회의실 칠판: 지금 진행 중인 업무. */
  setBoard(lines: { text: string; note: string }[]) {
    const key = JSON.stringify(lines);
    if (key === this.boardText) return;
    this.boardText = key;
    const canvas = this.board.image as HTMLCanvasElement, c = canvas.getContext("2d")!, font = '"Pretendard Variable", "Malgun Gothic", sans-serif';
    c.fillStyle = "#fbfcfc"; c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#22436b"; c.font = `700 50px ${font}`; c.fillText("진행 중인 업무", 44, 84);
    if (!lines.length) { c.fillStyle = "#7b8894"; c.font = `500 42px ${font}`; c.fillText("지금은 없습니다", 44, 170); }
    lines.slice(0, 4).forEach((l, i) => {
      c.fillStyle = "#1d2a36"; c.font = `600 42px ${font}`;
      let text = l.text;
      while (c.measureText(text).width > 760) text = `${text.slice(0, -2)}…`.replace("……", "…");
      c.fillText(text, 44, 172 + i * 78);
      c.fillStyle = "#1d63c9"; c.textAlign = "right"; c.fillText(l.note, 996, 172 + i * 78); c.textAlign = "left";
    });
    this.board.needsUpdate = true;
  }

  dispose() {
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.materials.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
  }
}
