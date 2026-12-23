import * as THREE from "three";
import { Person, OfficeSimulation } from "../sim/simulation";
import { Pose, Prop } from "../sim/types";
import { Look } from "../../../shared/types";

// 구성원 한 명의 3D 모델과 몸짓. 관절 각도의 목표값을 정해 두고 부드럽게 따라가게 한다.
const SCALE = 1.14, HIP = 0.44, SHOULDER = 0.86, HEAD = 1.14;
const G = {
  leg: new THREE.CapsuleGeometry(0.075, 0.28, 4, 10), arm: new THREE.CapsuleGeometry(0.055, 0.26, 4, 10), torso: new THREE.CapsuleGeometry(0.185, 0.24, 6, 16),
  head: new THREE.SphereGeometry(0.21, 24, 18), eye: new THREE.SphereGeometry(0.024, 8, 8), hand: new THREE.SphereGeometry(0.06, 10, 8), shoe: new THREE.BoxGeometry(0.13, 0.08, 0.21),
  hair: new THREE.SphereGeometry(0.228, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), bob: new THREE.CylinderGeometry(0.225, 0.235, 0.2, 20, 1, true, Math.PI * 0.32, Math.PI * 1.36), bun: new THREE.SphereGeometry(0.1, 12, 10),
  curl: new THREE.SphereGeometry(0.085, 10, 8), brim: new THREE.CylinderGeometry(0.16, 0.16, 0.025, 18), shadow: new THREE.CircleGeometry(0.27, 24), ring: new THREE.RingGeometry(0.36, 0.43, 40),
  cup: new THREE.CylinderGeometry(0.045, 0.036, 0.09, 12), folder: new THREE.BoxGeometry(0.2, 0.26, 0.025), can: new THREE.CylinderGeometry(0.06, 0.07, 0.12, 12), paddle: new THREE.CylinderGeometry(0.085, 0.085, 0.02, 18),
};
const PROP_COLOR: Record<Exclude<Prop, null>, number> = { cup: 0xffffff, folder: 0xe2b04a, book: 0x7a4b8c, can: 0x4c8fa8, paddle: 0xc23b3b };

interface Joints { armL: number; armR: number; spread: number; legL: number; legR: number; lean: number; nod: number; bob: number }

export class Figure {
  readonly root = new THREE.Group();
  readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private body = new THREE.Group();
  private head = new THREE.Group();
  private armL = new THREE.Group(); private armR = new THREE.Group();
  private legL = new THREE.Group(); private legR = new THREE.Group();
  private held = new THREE.Group();
  private materials: THREE.MeshStandardMaterial[] = [];
  private joints: Joints = { armL: 0, armR: 0, spread: 0.12, legL: 0, legR: 0, lean: 0, nod: 0, bob: 0 };
  private phase = Math.random() * 10;
  private prop: Prop = null;

  constructor(readonly id: string, look: Required<Look>, private online: boolean) {
    const skin = this.material(look.skin), shirt = this.material(look.shirt), hair = this.material(look.hair), trousers = this.material("#35414e"), shoe = this.material("#20262d");
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z); o.castShadow = true; o.userData.agent = id; parent.add(o);
      return o;
    };
    mesh(G.torso, shirt, this.body, 0, 0.7, 0);
    for (const [side, arm, leg] of [[-1, this.armL, this.legL], [1, this.armR, this.legR]] as const) {
      arm.position.set(side * 0.225, SHOULDER, 0); mesh(G.arm, shirt, arm, 0, -0.16, 0); mesh(G.hand, skin, arm, 0, -0.35, 0); this.body.add(arm);
      leg.position.set(side * 0.095, HIP, 0); mesh(G.leg, trousers, leg, 0, -0.18, 0); mesh(G.shoe, shoe, leg, 0, -0.39, 0.035); this.body.add(leg);
    }
    this.head.position.y = HEAD;
    mesh(G.head, skin, this.head);
    for (const x of [-0.075, 0.075]) mesh(G.eye, shoe, this.head, x, 0.01, 0.198);
    this.addHair(look.style, hair, mesh);
    this.held.position.set(0, -0.38, 0.07); this.armR.add(this.held);
    this.body.add(this.head);

    this.ring = new THREE.Mesh(G.ring, new THREE.MeshBasicMaterial({ color: 0x1d63c9, transparent: true, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.035; this.ring.visible = false;
    this.root.add(this.body, this.ring);
    this.root.scale.setScalar(SCALE);
  }

  private addHair(style: string, hair: THREE.Material, mesh: (g: THREE.BufferGeometry, m: THREE.Material, p: THREE.Object3D, x?: number, y?: number, z?: number) => THREE.Mesh) {
    if (style === "curly") {
      for (let i = 0; i < 11; i++) { const a = (i / 11) * Math.PI * 2; if (Math.cos(a) < 0.75) mesh(G.curl, hair, this.head, Math.sin(a) * 0.19, 0.09 + (i % 2) * 0.05, Math.cos(a) * 0.17 - 0.03); }
      for (const [x, z] of [[-0.08, 0.06], [0.08, 0.06], [0, -0.06], [0, 0.1]]) mesh(G.curl, hair, this.head, x, 0.18, z);
      return;
    }
    const cap = mesh(G.hair, hair, this.head, 0, 0.012, -0.012); cap.rotation.x = -0.32;
    if (style === "bob") { const b = mesh(G.bob, hair, this.head, 0, -0.05, -0.01); (b.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide; }
    if (style === "bun") mesh(G.bun, hair, this.head, 0, 0.19, -0.12);
    if (style === "cap") { cap.rotation.x = -0.1; const brim = mesh(G.brim, hair, this.head, 0, 0.06, 0.16); brim.rotation.x = 0.12; }
  }

  private material(color: string) {
    const c = new THREE.Color(color);
    // 연결되지 않은 구성원은 색을 뺀다. 이름표의 '연결 안 됨'과 함께 보인다.
    if (!this.online) { const g = c.r * 0.3 + c.g * 0.55 + c.b * 0.15; c.lerp(new THREE.Color(g, g, g), 0.75); }
    const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 });
    this.materials.push(m);
    return m;
  }

  /** still 이면 흔들림 없이 자세만 잡는다(움직임 줄이기 설정). */
  update(p: Person, sim: OfficeSimulation, dt: number, still: boolean) {
    const t = still ? 0 : sim.now + this.phase, to = pose(p.pose, t, p.height > 0), k = still ? 1 : 1 - Math.exp(-dt * 14), j = this.joints;
    for (const key of Object.keys(j) as (keyof Joints)[]) j[key] += (to[key] - j[key]) * k;
    this.root.position.set(p.pos.x, 0, p.pos.z);
    this.root.rotation.y = p.facing;
    this.body.position.y = (p.height > 0 ? p.height / SCALE - HIP + 0.05 : 0) + j.bob;
    this.body.rotation.x = j.lean;
    this.armL.rotation.set(j.armL, 0, -j.spread); this.armR.rotation.set(j.armR, 0, j.spread);
    this.legL.rotation.x = j.legL; this.legR.rotation.x = j.legR;
    this.head.rotation.x = j.nod;
    if (p.prop !== this.prop) this.hold(p.prop);
  }

  private hold(prop: Prop) {
    this.prop = prop;
    for (const c of [...this.held.children]) { this.held.remove(c); ((c as THREE.Mesh).material as THREE.Material).dispose(); }
    if (!prop) return;
    const geometry = { cup: G.cup, folder: G.folder, book: G.folder, can: G.can, paddle: G.paddle }[prop];
    const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: PROP_COLOR[prop], roughness: 0.7 }));
    m.castShadow = true;
    m.rotation.x = Math.PI / 2;
    if (prop === "book") m.scale.set(0.8, 0.7, 1.4);
    this.held.add(m);
  }

  dispose() {
    this.hold(null);
    this.materials.forEach((m) => m.dispose());
    this.ring.material.dispose();
  }
}

/** 몸짓별 관절 목표 각도. 팔은 음수가 앞으로 드는 쪽이다. */
function pose(kind: Pose, t: number, seated: boolean): Joints {
  const breath = Math.sin(t * 1.8) * 0.006, sit = seated ? -Math.PI / 2 : 0;
  const base: Joints = { armL: 0, armR: 0, spread: 0.12, legL: sit, legR: sit, lean: 0, nod: Math.sin(t * 0.5) * 0.05, bob: breath };
  switch (kind) {
    case "walk": { const s = Math.sin(t * 9); return { ...base, armL: s * 0.6, armR: -s * 0.6, legL: -s * 0.65, legR: s * 0.65, bob: Math.abs(Math.cos(t * 9)) * 0.03 }; }
    case "sit": return { ...base, armL: -0.65, armR: -0.75, spread: 0.02 };
    case "type": return { ...base, armL: -1.15 + Math.sin(t * 17) * 0.09, armR: -1.15 + Math.sin(t * 19 + 1) * 0.09, spread: -0.08, lean: 0.07, nod: 0.12 + Math.sin(t * 0.8) * 0.05 };
    case "raise": return { ...base, armL: -0.9, armR: -2.95 + Math.sin(t * 3) * 0.1, spread: 0.08, nod: -0.05 };
    case "cheer": { const up = Math.abs(Math.sin(t * 5)); return { ...base, armL: -2.8, armR: -2.8, spread: 0.3 + Math.sin(t * 10) * 0.12, bob: up * 0.13, nod: -0.15 }; }
    case "slump": return { ...base, armL: -1.35, armR: -1.35, spread: -0.15, lean: 0.38, nod: 0.45 };
    case "read": return { ...base, armL: -1.1, armR: -1.15, spread: -0.12, nod: 0.3 + Math.sin(t * 0.7) * 0.04 };
    case "drink": { const sip = Math.max(0, Math.sin(t * 0.8) - 0.55) * 2.2; return { ...base, armL: -0.6, armR: -0.95 - sip * 1.1, spread: 0, nod: -sip * 0.2 }; }
    case "talk": return { ...base, armL: -0.35 + Math.sin(t * 2.6) * 0.3, armR: -0.95 + Math.sin(t * 1.9) * 0.18, nod: Math.sin(t * 3) * 0.1 };
    case "play": { const hit = Math.sin(t * 4.4); return { ...base, armL: -0.4, armR: -1.1 + hit * 0.6, spread: 0.25, lean: 0.1, legL: hit * 0.18, legR: -hit * 0.18, bob: Math.abs(hit) * 0.02 }; }
    case "water": return { ...base, armL: 0, armR: -1.2 + Math.sin(t * 2) * 0.08, lean: 0.1, nod: 0.25 };
    default: return base;
  }
}
