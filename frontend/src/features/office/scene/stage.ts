import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { clock } from "../../../shared/live";
import { WorkMode } from "../sim/types";
import { FrameMeter } from "./dimension";
import { MAX_FPS, Pacer } from "./pace";
import { lookOf, PALETTES } from "./palette";
import { Figure } from "./person";
import { OfficeView, RING, ScreenPlace, ViewOptions } from "./view";
import { ScreenState, World } from "./world";

const SCREEN: Partial<Record<WorkMode, ScreenState>> = { working: "work", approval: "wait", error: "bad", done: "good" };
const VIEW = new THREE.Vector3(18, 21, 24);   // 남동쪽 위에서 내려다본다

/** three.js 장면 하나. React 는 만들고, 고르고, 치우는 일만 시킨다. */
export class Stage implements OfficeView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 160);
  private controls: OrbitControls;
  private world: World;
  private figures = new Map<string, Figure>();
  private observer: ResizeObserver;
  private frame = 0;
  private last = clock();
  private measured = clock();
  private meter = new FrameMeter();
  private pacer = new Pacer();
  private fps = MAX_FPS;
  private size = { w: 1, h: 1 };
  private focus: string | null = null;
  private hovered: string | null = null;
  private pressed = { x: 0, y: 0 };
  private touched = false;    // 사람이 화면을 움직인 뒤에는 크기가 바뀌어도 시점을 되돌리지 않는다
  private inset = { right: 0, bottom: 0 };

  constructor(private host: HTMLElement, private options: ViewOptions) {
    const { layout, theme, residents } = options, p = PALETTES[theme];
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = theme === "dark" ? 1.1 : 0.92;
    const el = this.renderer.domElement;
    el.setAttribute("aria-hidden", "true");
    host.prepend(el);

    this.scene.background = new THREE.Color(p.background);
    this.scene.add(new THREE.HemisphereLight(p.sky, p.ground, p.ambient));
    const sun = new THREE.DirectionalLight(p.sun, p.sunPower);
    sun.position.set(layout.width * 0.15, 26, layout.depth * 0.95); sun.target.position.set(layout.width / 2, 0, layout.depth / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
    const reach = Math.max(layout.width, layout.depth) * 0.72;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 80 });
    this.scene.add(sun, sun.target);

    this.world = new World(layout, p);
    this.scene.add(this.world.root);
    for (const r of residents) {
      const figure = new Figure(r.id, lookOf(r.id, r.look), r.online);
      this.figures.set(r.id, figure);
      this.scene.add(figure.root);
    }

    this.controls = new OrbitControls(this.camera, el);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, screenSpacePanning: false, minPolarAngle: 0.5, maxPolarAngle: 1.15, minAzimuthAngle: -0.35, maxAzimuthAngle: 1.45, zoomSpeed: 1.2 });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.controls.addEventListener("start", () => { this.touched = true; this.focus = null; });
    el.addEventListener("pointerdown", this.press); el.addEventListener("pointerup", this.release); el.addEventListener("pointermove", this.hover);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.home();
    this.frame = requestAnimationFrame(this.tick);
  }

  // ---- 시점 ----
  private resize() {
    this.size = { w: Math.max(1, this.host.clientWidth), h: Math.max(1, this.host.clientHeight) };
    this.renderer.setSize(this.size.w, this.size.h);
    const half = 10, aspect = this.size.w / this.size.h;
    Object.assign(this.camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    this.camera.updateProjectionMatrix();
    if (!this.touched) this.home();
  }

  /** 패널이 가리는 만큼을 빼고 사무실을 화면에 맞춘다. */
  setInset(right: number, bottom: number) {
    if (this.inset.right === right && this.inset.bottom === bottom) return;
    this.inset = { right, bottom };
    if (!this.touched) this.home();
  }

  home = () => {
    const { width: w, depth: d } = this.options.layout, target = new THREE.Vector3(w / 2, 0, d / 2);
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(VIEW);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
    const box = new THREE.Box2(), view = this.camera.matrixWorldInverse;
    for (const x of [0, w]) for (const z of [0, d]) for (const y of [0, 2.6]) { if (y && x && z) continue; const v = new THREE.Vector3(x, y, z).applyMatrix4(view); box.expandByPoint(new THREE.Vector2(v.x, v.y)); }
    const usableW = Math.max(200, this.size.w - this.inset.right), usableH = Math.max(200, this.size.h - this.inset.bottom), unit = 20 / this.size.h;   // zoom 1 에서 1px 의 길이
    const span = box.getSize(new THREE.Vector2()), fit = Math.min((usableW * unit) / (span.x + 1), (usableH * unit) / (span.y + 1.4));
    // 좁은 화면에서는 전체를 억지로 넣지 않고 사람이 보일 만큼 키운다.
    this.camera.zoom = Math.max(fit, 0.52);
    this.camera.updateProjectionMatrix();
    const center = box.getCenter(new THREE.Vector2()), shift = unit / this.camera.zoom / 2;
    this.shiftView(center.x + this.inset.right * shift, center.y - this.inset.bottom * shift);
  };

  /** 화면 기준으로 가로, 세로만큼 바닥 위를 옮긴다. */
  private shiftView(x: number, y: number) {
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const forward = new THREE.Vector3(up.x, 0, up.z), tilt = forward.length();
    const move = right.multiplyScalar(x).add(forward.normalize().multiplyScalar(y / tilt));
    this.controls.target.add(move); this.camera.position.add(move);
    this.controls.update();
  }

  zoomBy(factor: number) {
    this.touched = true;
    this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * factor, 0.3, 5);
    this.camera.updateProjectionMatrix();
  }

  reset() { this.touched = false; this.focus = null; this.home(); }

  /** 고른 사람을 화면 가운데로 따라간다. */
  follow(id: string | null) {
    this.focus = id;
    if (id) this.touched = true;
  }

  // ---- 고르기 ----
  private pick(e: PointerEvent): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect(), at = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(at, this.camera);
    const hit = ray.intersectObjects([...this.figures.values()].map((f) => f.root).filter((r) => r.visible), true).find((h) => h.object.userData.agent);
    return hit?.object.userData.agent ?? null;
  }
  private press = (e: PointerEvent) => { this.pressed = { x: e.clientX, y: e.clientY }; };
  private release = (e: PointerEvent) => { if (Math.hypot(e.clientX - this.pressed.x, e.clientY - this.pressed.y) < 6) this.options.onPick(this.pick(e)); };
  private hover = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.buttons) return;
    this.hovered = this.pick(e);
    this.renderer.domElement.style.cursor = this.hovered ? "pointer" : "grab";
  };

  // ---- 바깥에서 정하는 것 ----
  private shown: Set<string> | null = null;
  private selected: string | null = null;
  /** null 이면 모두 보인다. */
  setShown(ids: Set<string> | null) { this.shown = ids; }
  setSelected(id: string | null) { this.selected = id; }
  setFps(fps: number) { this.fps = fps; }
  setBoard(lines: { text: string; note: string }[]) { this.world.setBoard(lines); }

  // ---- 매 프레임 ----
  private tick = () => {
    this.frame = requestAnimationFrame(this.tick);
    const now = clock();
    // 일부러 덜 그리는 것과 기기가 느린 것을 구별하려고, 건너뛰는 차례까지 넣어 잰다
    if (this.meter.add(now - this.measured)) this.options.onSlow();
    this.measured = now;
    if (!this.pacer.ready(now, 1 / this.fps)) return;
    const dt = now - this.last, sim = this.options.simulation;
    this.last = now;
    sim.step(dt);
    let playing = 0;
    for (const [id, figure] of this.figures) {
      const person = sim.people.get(id)!, mode = sim.workOf(id).mode;
      figure.root.visible = !this.shown || this.shown.has(id);
      figure.update(person, sim, Math.min(dt, 0.1), this.options.still);
      const picked = id === this.selected || id === this.hovered, color = RING[mode];
      figure.ring.visible = picked || color !== undefined;
      figure.ring.material.color.setHex(color ?? 0x22436b);
      figure.ring.material.opacity = picked ? 1 : 0.75;
      figure.ring.scale.setScalar(picked ? 1.15 : 1);
      if (person.pose === "play") playing++;
      this.world.setScreen(id, SCREEN[mode] ?? "off", now);
    }
    this.world.setPingpong(playing >= 2 && !this.options.still, now);
    const target = this.focus && sim.people.get(this.focus);
    if (target) {
      const aim = new THREE.Vector3(target.pos.x, 0, target.pos.z), pull = 1 - Math.exp(-Math.min(dt, 0.1) * 5);
      const shift = 20 / this.size.h / this.camera.zoom / 2, right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), flat = new THREE.Vector3(up.x, 0, up.z), tilt = flat.length();
      aim.add(right.multiplyScalar(this.inset.right * shift)).add(flat.normalize().multiplyScalar((-this.inset.bottom * shift) / tilt));
      const move = aim.sub(this.controls.target).setY(0).multiplyScalar(pull);
      this.controls.target.add(move); this.camera.position.add(move);
      if (this.camera.zoom < 1.1) { this.camera.zoom += (1.1 - this.camera.zoom) * pull; this.camera.updateProjectionMatrix(); }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.options.onFrame(this.place, this.camera.zoom);
  };

  private place = (id: string): ScreenPlace | null => {
    const person = this.options.simulation.people.get(id), figure = this.figures.get(id);
    if (!person || !figure) return null;
    const v = new THREE.Vector3(person.pos.x, 1.7 + (person.height > 0 ? person.height - 0.4 : 0), person.pos.z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h, visible: figure.root.visible && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 };
  };

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.figures.forEach((f) => f.dispose());
    this.world.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
