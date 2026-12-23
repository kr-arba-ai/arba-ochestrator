import { clock } from "../../../shared/live";
import { Look } from "../../../shared/types";
import { WorkMode } from "../sim/types";
import { css, drawOffice, MARGIN, SCREEN_Y } from "./flatFurniture";
import { drawPerson } from "./flatPerson";
import { lookOf, Palette, PALETTES } from "./palette";
import { MAX_FPS, Pacer } from "./pace";
import { OfficeView, RING, ScreenPlace, ViewOptions } from "./view";

// 저사양용 2D 사무실. 배경은 미리 그려 둔 그림을 쓰고, 움직임이 있을 때만 다시 그린다.
// 걷는 사람이 있으면 정해 둔 프레임까지, 손짓만 있으면 초당 15번, 아무도 안 움직이면 1초에 한 번.
const GESTURE_FRAME = 1 / 15, IDLE_FRAME = 1;
const DRAW_SHARE = 0.25;                         // 그리는 데 시간의 4분의 1까지만 쓴다. 느린 기기는 그만큼 덜 자주 그린다
const MIN_SCALE = 10, MAX_SCALE = 110, READABLE = 22, CLOSE_UP = 40;   // 1칸(1m)의 픽셀 수
const NAME_SCALE = 42;                           // 이 배율을 3D 의 zoom 1 로 친다(이름표를 숨기는 기준)
const BACKDROP_SCALES = [36, 60, 80], MAX_RATIO = 1.5, TOUCH_REACH = 20, TOP_BAR = 50;
const SCREEN: Partial<Record<WorkMode, string>> = { working: "#4d9bff", approval: "#ffb340", error: "#ff5b52", done: "#4fd08a" };
const MOVING = new Set(["walk", "type", "raise", "cheer", "talk", "play"]);

interface Pointer { x: number; y: number }

export class FlatStage implements OfficeView {
  private canvas = document.createElement("canvas");
  private c = this.canvas.getContext("2d")!;
  private palette: Palette;
  private looks: Map<string, { look: Required<Look>; online: boolean }>;
  private backdrop: { image: HTMLCanvasElement; scale: number } | null = null;
  private observer: ResizeObserver;
  private frame = 0;
  private last = clock();
  private drawnAt = 0;
  private drawCost = 0;       // 한 번 그리는 데 걸리는 시간(초)의 평균
  private walking = true;
  private pacer = new Pacer();
  private fps = MAX_FPS;
  private dirty = true;
  private size = { w: 1, h: 1 };
  private ratio = 1;
  private view = { x: 0, z: 0, scale: 30 };   // 화면 가운데에 놓인 바닥 위치와 배율
  private touched = false;
  private focus: string | null = null;
  private inset = { right: 0, bottom: 0 };
  private shown: Set<string> | null = null;
  private selected: string | null = null;
  private hovered: string | null = null;
  private pointers = new Map<number, Pointer>();
  private travelled = 0;

  constructor(private host: HTMLElement, private options: ViewOptions) {
    this.palette = PALETTES[options.theme];
    this.looks = new Map(options.residents.map((r) => [r.id, { look: lookOf(r.id, r.look), online: r.online }]));
    const el = this.canvas;
    el.setAttribute("aria-hidden", "true");
    host.prepend(el);
    el.addEventListener("pointerdown", this.press); el.addEventListener("pointermove", this.move); el.addEventListener("pointerup", this.release);
    el.addEventListener("pointercancel", this.cancel); el.addEventListener("wheel", this.wheel, { passive: false });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  // ---- 시점 ----
  private resize() {
    this.size = { w: Math.max(1, this.host.clientWidth), h: Math.max(1, this.host.clientHeight) };
    this.ratio = Math.min(window.devicePixelRatio, MAX_RATIO);
    this.canvas.width = Math.round(this.size.w * this.ratio); this.canvas.height = Math.round(this.size.h * this.ratio);
    this.canvas.style.width = `${this.size.w}px`; this.canvas.style.height = `${this.size.h}px`;
    if (!this.touched) this.home();
    this.draw();
  }
  /** 사무실 전체를 맞춘다. 좁은 화면에서는 전체를 억지로 넣지 않고 사람이 보일 만큼 키운다. */
  private home() {
    const { width, depth } = this.options.layout, w = this.size.w - this.inset.right, h = this.size.h - this.inset.bottom;
    const scale = Math.max(READABLE, Math.min(w / (width + 1), (h - TOP_BAR) / (depth + 1)));
    const cut = Math.max(0, width + 1 - w / scale);   // 다 들어가지 않으면 책상이 모인 왼쪽을 보여 준다
    this.view = { scale, x: (width - cut) / 2 + this.inset.right / scale / 2, z: depth / 2 + (this.inset.bottom - TOP_BAR) / scale / 2 };
    this.dirty = true;
  }
  setInset(right: number, bottom: number) {
    if (this.inset.right === right && this.inset.bottom === bottom) return;
    this.inset = { right, bottom };
    if (!this.touched) this.home();
  }
  zoomBy(factor: number) { this.zoomAt(factor, this.size.w / 2, this.size.h / 2); }
  reset() { this.touched = false; this.focus = null; this.home(); }
  follow(id: string | null) { this.focus = id; if (id) this.touched = true; this.dirty = true; }

  /** 화면의 한 점을 붙잡은 채로 키우거나 줄인다. */
  private zoomAt(factor: number, sx: number, sy: number) {
    const before = this.toFloor(sx, sy);
    this.view.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.view.scale * factor));
    const after = this.toFloor(sx, sy);
    this.pan(before.x - after.x, before.z - after.z);
  }
  private pan(x: number, z: number) {
    const { width, depth } = this.options.layout, v = this.view;
    v.x = Math.min(width, Math.max(0, v.x + x)); v.z = Math.min(depth, Math.max(0, v.z + z));
    this.touched = true; this.dirty = true;
  }
  private toFloor(sx: number, sy: number) { const v = this.view; return { x: v.x + (sx - this.size.w / 2) / v.scale, z: v.z + (sy - this.size.h / 2) / v.scale }; }
  private toScreen(x: number, z: number) { const v = this.view; return { x: (x - v.x) * v.scale + this.size.w / 2, y: (z - v.z) * v.scale + this.size.h / 2 }; }

  // ---- 손가락과 마우스 ----
  private at(e: PointerEvent | WheelEvent): Pointer { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  private press = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    this.travelled = this.pointers.size ? Infinity : 0;   // 두 손가락은 고르기가 아니다
    this.pointers.set(e.pointerId, this.at(e));
  };
  private move = (e: PointerEvent) => {
    const now = this.at(e), before = this.pointers.get(e.pointerId);
    if (!before) {
      const id = e.pointerType === "touch" ? null : this.pick(now);
      if (id !== this.hovered) { this.hovered = id; this.dirty = true; this.canvas.style.cursor = id ? "pointer" : "grab"; }
      return;
    }
    const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
    this.pointers.set(e.pointerId, now);
    this.travelled += Math.hypot(now.x - before.x, now.y - before.y);
    if (this.travelled < 6) return;
    this.focus = null;
    const share = this.view.scale * (other ? 2 : 1);   // 두 손가락이면 가운데 점이 절반만 움직인다
    this.pan((before.x - now.x) / share, (before.y - now.y) / share);
    if (other) {
      const was = Math.hypot(before.x - other.x, before.y - other.y), is = Math.hypot(now.x - other.x, now.y - other.y);
      if (was > 10) this.zoomAt(is / was, (now.x + other.x) / 2, (now.y + other.y) / 2);
    }
  };
  private release = (e: PointerEvent) => {
    if (this.pointers.delete(e.pointerId) && this.travelled < 6) this.options.onPick(this.pick(this.at(e)));
  };
  private cancel = (e: PointerEvent) => { this.pointers.delete(e.pointerId); };
  private wheel = (e: WheelEvent) => { e.preventDefault(); this.focus = null; const p = this.at(e); this.zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y); };

  private pick(p: Pointer): string | null {
    let best: string | null = null, near = Math.max(TOUCH_REACH, this.view.scale * 0.5);
    for (const [id, person] of this.options.simulation.people) {
      if (!this.visible(id)) continue;
      const s = this.toScreen(person.pos.x, person.pos.z), gap = Math.hypot(s.x - p.x, s.y - p.y);
      if (gap < near) { near = gap; best = id; }
    }
    return best;
  }

  // ---- 바깥에서 정하는 것 ----
  private visible(id: string) { return this.looks.has(id) && (!this.shown || this.shown.has(id)); }
  setShown(ids: Set<string> | null) { this.shown = ids; this.dirty = true; }
  setSelected(id: string | null) { this.selected = id; this.dirty = true; }
  setFps(fps: number) { this.fps = fps; }
  setBoard() { /* 위에서 보면 칠판 글씨가 보이지 않는다. 같은 내용이 업무 패널에 있다. */ }

  // ---- 그리기 ----
  private tick = () => {
    this.frame = requestAnimationFrame(this.tick);
    const now = clock(), dt = now - this.last;
    const wait = this.walking || this.focus ? Math.min(GESTURE_FRAME, Math.max(1 / this.fps, this.drawCost / DRAW_SHARE)) : GESTURE_FRAME;
    if (!this.pacer.ready(now, wait) && !this.dirty) return;
    const sim = this.options.simulation;
    this.last = now;
    sim.step(dt);
    this.chase(Math.min(dt, 0.1));
    const people = [...sim.people.values()].filter((p) => this.visible(p.id));
    this.walking = people.some((p) => !p.arrived);
    const gesturing = !this.options.still && people.some((p) => MOVING.has(p.pose));
    if (!this.walking && !gesturing && !this.dirty && now - this.drawnAt < IDLE_FRAME) return;
    const started = performance.now();
    this.draw();
    this.drawCost += ((performance.now() - started) / 1000 - this.drawCost) * 0.1;
  };

  /** 고른 사람을 화면 가운데로 따라간다. */
  private chase(dt: number) {
    const target = this.focus && this.options.simulation.people.get(this.focus);
    if (!target) return;
    const v = this.view, pull = 1 - Math.exp(-dt * 5);
    if (v.scale < CLOSE_UP - 0.5) { v.scale += (CLOSE_UP - v.scale) * pull; this.dirty = true; }
    const dx = target.pos.x + this.inset.right / v.scale / 2 - v.x, dz = target.pos.z + this.inset.bottom / v.scale / 2 - v.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.02) this.pan(dx * pull, dz * pull);
  }

  private background() {
    const need = this.view.scale * this.ratio, scale = BACKDROP_SCALES.find((s) => s >= need) ?? BACKDROP_SCALES[BACKDROP_SCALES.length - 1];
    if (this.backdrop?.scale !== scale) this.backdrop = { scale, image: drawOffice(this.options.layout, this.palette, scale) };
    return this.backdrop!.image;
  }

  private draw() {
    const { c, view: v, options: { simulation: sim, layout, still } } = this, origin = this.toScreen(0, 0), k = v.scale * this.ratio;
    this.dirty = false; this.drawnAt = clock();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = css(this.palette.background); c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(k, 0, 0, k, origin.x * this.ratio, origin.y * this.ratio);
    c.drawImage(this.background(), -MARGIN, -MARGIN, layout.width + MARGIN * 2, layout.depth + MARGIN * 2);
    this.screens();
    for (const [id, { look, online }] of this.looks) {
      const person = sim.people.get(id);
      if (!person || !this.visible(id)) continue;
      const picked = id === this.selected || id === this.hovered, color = RING[sim.workOf(id).mode];
      drawPerson(c, person, look, online, picked || color !== undefined ? css(color ?? 0x1d63c9) : null, picked, still ? 0 : sim.now + id.length);
    }
    this.options.onFrame(this.place, v.scale / NAME_SCALE);
  }

  /** 일하는 사람의 모니터에 불을 켠다. */
  private screens() {
    const { c, options: { simulation: sim, layout } } = this;
    for (const f of layout.furniture) {
      const color = f.owner && SCREEN[sim.workOf(f.owner).mode];
      if (!color) continue;
      c.save(); c.translate(f.x, f.z); c.rotate(-f.rot + (f.type === "leadDesk" ? Math.PI : 0));
      c.fillStyle = color; c.fillRect(-0.39, SCREEN_Y + 0.02, 0.78, 0.07); c.globalAlpha = 0.25; c.fillRect(-0.39, SCREEN_Y + 0.09, 0.78, 0.25);
      c.restore();
    }
  }

  private place = (id: string): ScreenPlace | null => {
    const person = this.options.simulation.people.get(id);
    if (!person) return null;
    const { x, y } = this.toScreen(person.pos.x, person.pos.z - 0.45), edge = 30;
    return { x, y, visible: this.visible(id) && x > -edge && y > -edge && x < this.size.w + edge && y < this.size.h + edge };
  };

  dispose() { cancelAnimationFrame(this.frame); this.observer.disconnect(); this.canvas.remove(); }
}
