import { Activity, emptyActivity, FREE } from "./activity";
import { LEAD } from "./layout";
import { Navigator } from "./pathfinding";
import { AgentWork, Layout, Point, Pose, Prop, Spot, SpotKind } from "./types";

// 사무실 사람들의 움직임. 화면을 모르는 순수 로직이라 그대로 시험할 수 있다.
//   일이 있으면  → 상태에 맞는 자리(책상, 회의실, 자료실, 결재대)로 간다
//   일이 없으면  → 커피, 소파, 산책, 수다, 탁구 같은 쉬는 행동을 고른다

const WALK_SPEED = 1.7, HURRY_SPEED = 2.6, TURN_SPEED = 9;
const CHEER_SECONDS = 5, ERROR_SECONDS = 45, SEARCH_SECONDS = 9, VISIT_SECONDS = 3.2;

export interface Person {
  id: string;
  pos: Point; height: number; facing: number;
  pose: Pose; prop: Prop;
  spot: Spot | null;        // 차지한 자리(가는 중 포함)
  route: Point[];
  arrived: boolean;
  /** 지금 하려는 일의 이름. 바뀔 때만 새로 움직인다. */
  intent: string;
  restUntil: number;
  partner: string;
  hurry: boolean;
}

interface Plan { intent: string; kind?: SpotKind; spotId?: string; point?: Point; pose: Pose; prop?: Prop; facing?: number; hurry?: boolean }

interface Leisure { kind: SpotKind; pose: Pose; prop: Prop; seconds: [number, number]; weight: number }
const LEISURE: Leisure[] = [
  { kind: "coffee", pose: "stand", prop: "cup", seconds: [4, 7], weight: 3 },
  { kind: "cafe", pose: "drink", prop: "cup", seconds: [14, 28], weight: 3 },
  { kind: "sofa", pose: "sit", prop: "cup", seconds: [16, 34], weight: 3 },
  { kind: "library", pose: "read", prop: "book", seconds: [10, 20], weight: 1.5 },
  { kind: "window", pose: "stand", prop: "cup", seconds: [8, 16], weight: 1.5 },
  { kind: "plant", pose: "water", prop: "can", seconds: [5, 9], weight: 1 },
  { kind: "desk", pose: "sit", prop: null, seconds: [14, 30], weight: 4 },
];
/** 둘이 함께 하는 행동. */
const TOGETHER: Leisure[] = [
  { kind: "chat", pose: "talk", prop: "cup", seconds: [12, 22], weight: 2 },
  { kind: "pingpong", pose: "play", prop: "paddle", seconds: [16, 30], weight: 1.2 },
];

export class OfficeSimulation {
  readonly people = new Map<string, Person>();
  now = 0;
  private activity: Activity = emptyActivity();
  private taken = new Map<string, string>();   // 자리 id -> 사람 id
  private navigator: Navigator;
  private spots: Map<string, Spot>;

  constructor(readonly layout: Layout, ids: string[], private random: () => number = Math.random, startAt = 0) {
    this.now = startAt;
    this.navigator = new Navigator(layout);
    this.spots = new Map(layout.spots.map((s) => [s.id, s]));
    for (const id of ids) {
      const desk = this.deskOf(id), start = desk?.pos ?? { x: layout.width / 2, z: layout.depth / 2 };
      const person: Person = {
        id, pos: { ...start }, height: desk?.seatHeight ?? 0, facing: desk?.facing ?? 0, pose: "sit", prop: null, spot: desk ?? null, route: [],
        arrived: true, intent: "rest:desk", restUntil: startAt + this.random() * 12, partner: "", hurry: false,
      };
      if (desk) this.taken.set(desk.id, id);
      this.people.set(id, person);
    }
  }

  /** 구성원이 바뀌어 사무실을 다시 지을 때, 있던 사람은 서 있던 곳에서 이어서 움직이게 한다. */
  adopt(previous: OfficeSimulation) {
    for (const [id, old] of previous.people) {
      const p = this.people.get(id);
      if (!p || !this.navigator.isFree(old.pos)) continue;
      if (p.spot) this.taken.delete(p.spot.id);
      Object.assign(p, { pos: { ...old.pos }, facing: old.facing, height: 0, pose: "stand", spot: null, intent: "rest:", restUntil: 0 });
    }
  }

  setActivity(activity: Activity) { this.activity = activity; }

  workOf(id: string): AgentWork { return this.activity.agents[id] ?? FREE; }

  /** seconds 만큼 흐르게 한다. 탭을 오래 떠났다 오면 마지막 2초만 움직임을 계산하고 시계는 맞춘다. */
  step(seconds: number) {
    this.now += Math.max(0, seconds - 2);
    for (let left = Math.min(seconds, 2); left > 1e-6;) {
      const dt = Math.min(left, 0.05);
      left -= dt;
      this.now += dt;
      for (const person of this.people.values()) {
        this.decide(person);
        this.move(person, dt);
      }
    }
  }

  // ---- 무엇을 할지 ----
  private deskOf(id: string) { return this.spots.get(this.layout.desks[id]); }

  private decide(p: Person) {
    const plan = this.workPlan(p);
    if (plan) {
      if (plan.intent !== p.intent) this.start(p, plan);
      return;
    }
    const resting = p.intent.startsWith("rest:");
    if (!resting || (p.arrived && this.now >= p.restUntil)) this.rest(p);
  }

  /** 업무 상태에 맞는 행동. 일이 없으면 null. */
  private workPlan(p: Person): Plan | null {
    const work = this.workOf(p.id), age = this.now - work.since;
    if (p.id === LEAD) {
      const visit = this.activity.visits.find((v) => this.now - v.at < 14 && !this.visited.has(this.visitKey(v)));
      const target = visit && this.deskOf(visit.to);
      if (visit && target) {
        const key = this.visitKey(visit);
        if (p.intent === `visit:${key}` && p.arrived && this.now >= p.restUntil) this.visited.add(key);
        else return { intent: `visit:${key}`, point: this.beside(target), facing: this.angle(this.beside(target), target.pos), pose: "talk", prop: "folder", hurry: true };
      }
    }
    switch (work.mode) {
      case "working":
        if (work.tool === "search_knowledge" && this.now - work.toolAt < SEARCH_SECONDS) return { intent: "search", kind: "library", pose: "read", prop: "book", hurry: true };
        return { intent: "work", spotId: this.layout.desks[p.id], pose: "type", hurry: true };
      case "queued": return { intent: "queue", spotId: this.layout.desks[p.id], pose: "sit" };
      case "standby": return { intent: "standby", kind: "meeting", pose: "sit" };
      case "approval": return { intent: "approval", kind: "approval", pose: "raise", prop: "folder", hurry: true };
      case "error": return age < ERROR_SECONDS ? { intent: "error", spotId: this.layout.desks[p.id], pose: "slump" } : null;
      case "done": return age < CHEER_SECONDS ? { intent: "cheer", pose: "cheer" } : null;
      default: return null;
    }
  }

  private visited = new Set<string>();
  private visitKey(v: { to: string; at: number }) { return `${v.to}@${v.at.toFixed(2)}`; }

  private beside(desk: Spot): Point {
    const p = { x: desk.approach.x + 0.6, z: desk.approach.z };
    return this.navigator.isFree(p) ? p : desk.approach;
  }

  private start(p: Person, plan: Plan) {
    this.breakUp(p);
    const spot = plan.spotId ? this.spots.get(plan.spotId) : plan.kind ? this.freeSpot(plan.kind, p) : undefined;
    p.intent = plan.intent;
    p.hurry = !!plan.hurry;
    p.partner = "";
    if (!spot && !plan.point) {
      // 그 자리에서 하는 행동(만세), 또는 빈자리가 없을 때는 제 책상에서 기다린다.
      if (plan.kind) return this.go(p, this.deskOf(p.id) ?? null, plan.pose, plan.prop ?? null);
      p.route = []; p.arrived = true; p.pose = plan.pose; p.prop = plan.prop ?? null; p.height = 0;
      return;
    }
    if (spot) this.go(p, spot, plan.pose, plan.prop ?? null);
    else this.go(p, { id: "", kind: "chat", approach: plan.point!, pos: plan.point!, facing: plan.facing ?? 0, seatHeight: 0 }, plan.pose, plan.prop ?? null);
    p.restUntil = Infinity;
  }

  private rest(p: Person) {
    this.breakUp(p);
    const cup = p.intent === "rest:coffee";
    // 가끔은 쉬고 있는 다른 사람을 불러 함께 논다.
    if (!cup && this.random() < 0.3) {
      const friend = [...this.people.values()].find((o) => o !== p && o.intent.startsWith("rest:") && !o.partner && o.arrived && this.workOf(o.id).mode !== "working" && !this.workPlan(o));
      const together = this.pick(TOGETHER), pair = friend && this.freePair(together.kind);
      if (friend && pair) {
        const until = this.now + this.between(together.seconds) + 8;
        [p, friend].forEach((one, i) => {
          one.intent = `rest:${together.kind}`; one.hurry = false; one.restUntil = until;
          this.go(one, pair[i], together.pose, together.prop);
        });
        p.partner = friend.id; friend.partner = p.id;
        return;
      }
    }
    // 커피를 내렸으면 들고 앉을 곳으로 간다.
    const options = cup ? LEISURE.filter((l) => ["cafe", "sofa", "window"].includes(l.kind)) : LEISURE.filter((l) => `rest:${l.kind}` !== p.intent);
    const choice = this.pick(options), spot = choice.kind === "desk" ? this.deskOf(p.id) : this.freeSpot(choice.kind, p);
    const target = spot ?? this.deskOf(p.id) ?? null;
    p.intent = spot ? `rest:${choice.kind}` : "rest:desk";
    p.hurry = false; p.partner = "";
    p.restUntil = this.now + this.between(choice.seconds);
    this.go(p, target, spot ? choice.pose : "sit", choice.prop);
  }

  /** 함께 놀던 상대가 있으면 놓아준다. */
  private breakUp(p: Person) {
    const friend = p.partner && this.people.get(p.partner);
    if (friend && friend.partner === p.id) { friend.partner = ""; friend.restUntil = Math.min(friend.restUntil, this.now + 1.5); }
    p.partner = "";
  }

  // ---- 자리 ----
  private freeSpot(kind: SpotKind, p: Person): Spot | undefined {
    const free = this.layout.spots.filter((s) => s.kind === kind && (!this.taken.has(s.id) || this.taken.get(s.id) === p.id));
    return kind === "approval" || kind === "meeting" ? free[0] : free[Math.floor(this.random() * free.length)];
  }
  private freePair(kind: SpotKind): [Spot, Spot] | undefined {
    const spots = this.layout.spots.filter((s) => s.kind === kind), pairs: [Spot, Spot][] = [];
    for (let i = 0; i + 1 < spots.length; i += 2) if (!this.taken.has(spots[i].id) && !this.taken.has(spots[i + 1].id)) pairs.push([spots[i], spots[i + 1]]);
    return pairs[Math.floor(this.random() * pairs.length)];
  }

  // ---- 움직이기 ----
  private goalPose: Map<string, { pose: Pose; prop: Prop }> = new Map();

  private go(p: Person, spot: Spot | null, pose: Pose, prop: Prop) {
    this.goalPose.set(p.id, { pose, prop });
    if (spot && p.spot?.id === spot.id && spot.id && p.arrived && p.pos.x === spot.pos.x && p.pos.z === spot.pos.z) { this.settle(p); return; }
    // 앉아 있던 자리에서는 먼저 옆으로 빠져나온 뒤 길을 찾는다.
    const exit = p.spot && p.arrived ? p.spot.approach : null;
    if (p.spot && this.taken.get(p.spot.id) === p.id) this.taken.delete(p.spot.id);
    p.spot = spot;
    if (spot?.id) this.taken.set(spot.id, p.id);
    const path = spot ? this.navigator.path(exit ?? p.pos, spot.approach) ?? [spot.approach] : [];
    p.route = spot ? [...(exit ? [exit] : []), ...path, spot.pos] : [];
    p.arrived = false; p.height = 0; p.pose = "walk";
    p.prop = prop === "cup" && p.prop !== "cup" && spot?.kind !== "cafe" && spot?.kind !== "sofa" ? null : prop;
  }

  private settle(p: Person) {
    const goal = this.goalPose.get(p.id);
    p.arrived = true;
    p.pose = goal?.pose ?? "stand"; p.prop = goal?.prop ?? null;
    p.height = p.spot?.seatHeight ?? 0;
    if (p.intent.startsWith("visit:")) p.restUntil = this.now + VISIT_SECONDS;
  }

  private move(p: Person, dt: number) {
    if (p.arrived) {
      if (p.spot) this.turn(p, p.spot.facing, dt);
      return;
    }
    let distance = (p.hurry ? HURRY_SPEED : WALK_SPEED) * dt;
    while (distance > 0 && p.route.length) {
      const next = p.route[0], dx = next.x - p.pos.x, dz = next.z - p.pos.z, gap = Math.hypot(dx, dz);
      if (gap > 0.02) this.turn(p, Math.atan2(dx, dz), dt);
      if (gap <= distance) { p.pos = { ...next }; p.route.shift(); distance -= gap; }
      else { p.pos = { x: p.pos.x + (dx / gap) * distance, z: p.pos.z + (dz / gap) * distance }; distance = 0; }
    }
    if (!p.route.length) this.settle(p);
  }

  private turn(p: Person, to: number, dt: number) {
    const gap = Math.atan2(Math.sin(to - p.facing), Math.cos(to - p.facing));
    p.facing += gap * Math.min(1, TURN_SPEED * dt);
  }

  private angle(from: Point, to: Point) { return Math.atan2(to.x - from.x, to.z - from.z); }
  private between([a, b]: [number, number]) { return a + this.random() * (b - a); }
  private pick<T extends { weight: number }>(items: T[]): T {
    let left = this.random() * items.reduce((sum, i) => sum + i.weight, 0);
    return items.find((i) => (left -= i.weight) <= 0) ?? items[items.length - 1];
  }
}

const REST_LABEL: Record<string, string> = {
  coffee: "커피 내리는 중", cafe: "카페에서 쉬는 중", sofa: "소파에서 쉬는 중", library: "책 읽는 중", window: "창밖 보는 중", plant: "화분에 물 주는 중",
  desk: "자리에 있음", chat: "수다 중", pingpong: "탁구 치는 중",
};
/** 쉬는 사람이 지금 무엇을 하는지 한마디로. */
export const restLabel = (p: Person) => (p.arrived ? REST_LABEL[p.intent.slice(5)] : "이동 중") ?? "대기 중";
