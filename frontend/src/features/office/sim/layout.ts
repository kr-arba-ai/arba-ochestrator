import { Furniture, FurnitureType, Layout, Point, Spot, SpotKind, Zone } from "./types";

// 사무실 배치. 구성원 수에 따라 책상 섬(팀)이 늘어나고, 그만큼 건물이 남쪽으로 길어진다.
const WIDTH = 27, ROOM_DEPTH = 6, EAST = 18.4, WORK_LEFT = 1.7;
const DESK_W = 1.75, ISLAND_DEPTH = 5, MIN_DEPTH = 18.8, BASE_ROWS = 2, ISLAND_MAX = 14;
export const LEAD = "supervisor";
const S = 0, N = Math.PI, E = Math.PI / 2, W = -Math.PI / 2;   // 바라보는 방향

const SIZE: Record<FurnitureType, [number, number]> = {
  desk: [1.6, 0.8], leadDesk: [2, 0.9], bossDesk: [2.6, 1.1], meetingTable: [4.4, 1.5], chair: [0.5, 0.5], cafeTable: [0.9, 0.9], stool: [0.4, 0.4],
  sofa: [2.3, 0.9], coffeeBar: [4.4, 0.8], shelf: [1.9, 0.45], plant: [0.55, 0.55], pingpong: [2.6, 1.5], rug: [4, 3], whiteboard: [2.6, 0.12],
  cooler: [0.45, 0.45], printer: [0.9, 0.6], fridge: [0.9, 0.8], lamp: [0.35, 0.35], coffeeTable: [1.1, 0.6], partition: [1, 0.08],
};
export const PASSABLE = new Set<FurnitureType>(["rug", "chair", "stool"]);

export interface Seat { id: string; team: string }

export function buildLayout(people: Seat[], teamOrder: string[]): Layout {
  const furniture: Furniture[] = [], spots: Spot[] = [], zones: Zone[] = [], desks: Record<string, string> = {};
  const put = (type: FurnitureType, x: number, z: number, rot = S, extra: Partial<Furniture> = {}) => {
    const [w, d] = SIZE[type];
    furniture.push({ type, x, z, rot, w, d, ...extra });
  };
  const spot = (kind: SpotKind, pos: Point, facing: number, approach: Point = pos, seatHeight = 0) => {
    const id = `${kind}-${spots.length}`;
    spots.push({ id, kind, pos, approach, facing, seatHeight });
    return id;
  };
  const zone = (id: Zone["id"], label: string, x: number, z: number) => zones.push({ id, label, x, z });
  /** 가로(z 고정)나 세로(x 고정) 유리 칸막이. */
  const wall = (x1: number, z1: number, x2: number, z2: number) => {
    const horizontal = z1 === z2;
    put("partition", (x1 + x2) / 2, (z1 + z2) / 2, horizontal ? S : E, { w: horizontal ? x2 - x1 : z2 - z1 });
  };

  // ---- 팀별 책상 섬 ----
  const teams = [...new Set([...teamOrder, ...people.map((p) => p.team)])].map((team) => ({ team, members: people.filter((p) => p.team === team) }))
    .flatMap(({ team, members }) => Array.from({ length: Math.ceil(members.length / ISLAND_MAX) }, (_, i) => ({ team, members: members.slice(i * ISLAND_MAX, (i + 1) * ISLAND_MAX) })));
  const widths = teams.map((t) => Math.ceil(t.members.length / 2) * DESK_W + 1.7), total = widths.reduce((a, b) => a + b, 0);
  // 사람이 적으면 한 줄로 늘어놓지 않고 두 줄로 나눠서 빈 바닥이 넓게 남지 않게 한다.
  const rowEnd = Math.min(EAST, WORK_LEFT + Math.max(total / BASE_ROWS + 1, ...widths));
  let x = WORK_LEFT, z = ROOM_DEPTH + 3.6;
  for (const { team, members } of teams) {
    const columns = Math.ceil(members.length / 2), width = columns * DESK_W;
    if (x > WORK_LEFT && x + width > rowEnd) { x = WORK_LEFT; z += ISLAND_DEPTH; }
    zone(`team:${team}`, team, x + width / 2, z);
    members.forEach((m, i) => {
      const north = i % 2 === 0, cx = x + (Math.floor(i / 2) + 0.5) * DESK_W;
      const side = north ? -1 : 1;
      put("desk", cx, z + side * 0.42, north ? N : S, { owner: m.id });
      put("chair", cx, z + side * 1.12, north ? S : N);
      desks[m.id] = spot("desk", { x: cx, z: z + side * 1.12 }, north ? S : N, { x: cx, z: z + side * 1.75 }, 0.46);
    });
    x += width + 1.7;
  }
  const depth = Math.max(MIN_DEPTH, z + 4.2);

  // ---- 감독실 ----
  put("rug", 2.7, 3.2, S, { w: 4, d: 3.4, tint: "lead" });
  put("leadDesk", 2.7, 2.6, S, { owner: LEAD });
  put("chair", 2.7, 1.7, S);
  desks[LEAD] = spot("desk", { x: 2.7, z: 1.7 }, S, { x: 1.2, z: 1.7 }, 0.46);
  put("plant", 0.6, 0.6); put("whiteboard", 5.28, 3, W);
  wall(0, ROOM_DEPTH, 3.2, ROOM_DEPTH); wall(4.7, ROOM_DEPTH, 5.4, ROOM_DEPTH); wall(5.4, 0, 5.4, ROOM_DEPTH);
  zone("lead", "감독실", 2.7, 0.4);

  // ---- 회의실: 업무에 참여했지만 아직 차례가 아닌 사람들이 모인다 ----
  put("rug", 9.1, 3, S, { w: 6.6, d: 4.6, tint: "meeting" });
  put("meetingTable", 9.1, 3);
  put("whiteboard", 9.1, 0.12, S);
  for (let i = 0; i < 4; i++) {
    const cx = 7.45 + i * 1.1;
    put("chair", cx, 1.75, S); put("chair", cx, 4.25, N);
    spot("meeting", { x: cx, z: 1.75 }, S, { x: cx, z: 1.15 }, 0.46);
    spot("meeting", { x: cx, z: 4.25 }, N, { x: cx, z: 4.95 }, 0.46);
  }
  wall(5.4, ROOM_DEPTH, 10.6, ROOM_DEPTH); wall(12.1, ROOM_DEPTH, 12.8, ROOM_DEPTH); wall(12.8, 0, 12.8, ROOM_DEPTH);
  zone("meeting", "회의실", 9.1, 0.4);

  // ---- 자료실: 지식 검색을 하면 여기로 온다 ----
  put("rug", 16.1, 3, S, { w: 5.2, d: 3.6, tint: "library" });
  for (let i = 0; i < 3; i++) {
    put("shelf", 14.05 + i * 2.05, 0.35, S);
    spot("library", { x: 14.05 + i * 2.05, z: 1.05 }, N);
  }
  put("shelf", 18.9, 3.4, W); put("shelf", 13.1, 3.4, E);
  spot("library", { x: 18.2, z: 3.4 }, E); spot("library", { x: 13.8, z: 3.4 }, W);
  put("cafeTable", 16, 3.4, S, { tint: "wood" });
  zone("library", "자료실", 16.1, 0.4);

  // ---- 카페 ----
  put("coffeeBar", 23, 0.55); put("fridge", 26.1, 0.55); put("cooler", 20.2, 0.45);
  for (const cx of [21.9, 23, 24.1]) spot("coffee", { x: cx, z: 1.45 }, N);
  for (const [tx, tz] of [[21.4, 4.2], [24.9, 4.2]]) {
    put("cafeTable", tx, tz);
    for (const [dx, dz, facing] of [[-0.85, 0, E], [0.85, 0, W], [0, 0.85, N]] as const) {
      put("stool", tx + dx, tz + dz);
      spot("cafe", { x: tx + dx, z: tz + dz }, facing, { x: tx + dx * 1.6, z: tz + dz * 1.6 }, 0.52);
    }
  }
  zone("cafe", "카페", 23, 0.4);

  // ---- 라운지 ----
  const lz = 9.2;
  put("rug", 22.8, lz, S, { w: 6, d: 4, tint: "lounge" });
  put("sofa", 22.6, lz - 1.6, S); put("sofa", 25.5, lz, W); put("coffeeTable", 22.8, lz);
  for (const dx of [-0.6, 0.6]) spot("sofa", { x: 22.6 + dx, z: lz - 1.5 }, S, { x: 22.6 + dx, z: lz - 0.8 }, 0.4);
  for (const dz of [-0.6, 0.6]) spot("sofa", { x: 25.4, z: lz + dz }, W, { x: 24.7, z: lz + dz }, 0.4);
  put("lamp", 25.6, lz - 1.8); put("plant", 20.6, lz - 1.8);
  put("pingpong", 22.8, lz + 3.4);
  spot("pingpong", { x: 20.9, z: lz + 3.4 }, E); spot("pingpong", { x: 24.7, z: lz + 3.4 }, W);
  zone("lounge", "라운지", 22.6, lz - 2.2);

  // ---- 결재대: 사람(사용자)의 자리. 결재가 필요하면 앞에 와서 기다린다 ----
  const az = depth - 2.2;
  put("rug", 22.8, az - 0.6, S, { w: 7, d: 4, tint: "approval" });
  put("bossDesk", 22.8, az, N); put("chair", 22.8, az + 1, N);
  put("plant", 25.9, az + 0.8); put("lamp", 19.8, az + 0.8);
  for (let i = 0; i < 5; i++) spot("approval", { x: 22.8 + [0, -1.1, 1.1, -2.2, 2.2][i], z: az - 1.35 - (i > 2 ? 0.5 : 0) }, S);
  zone("approval", "결재대", 22.8, az);

  // ---- 창가, 화분, 서서 이야기하는 곳 ----
  put("printer", 18.9, ROOM_DEPTH + 1.4, W);
  for (const wz of [ROOM_DEPTH + 1.9, depth * 0.55, depth - 2.6]) {
    spot("window", { x: 0.75, z: wz }, W);
    if (wz > ROOM_DEPTH + 2) { put("plant", 0.5, wz + 1.3); spot("plant", { x: 1.05, z: wz + 1.3 }, W); }
  }
  put("plant", 18.2, depth - 0.8); spot("plant", { x: 18.2, z: depth - 1.45 }, S);
  for (const [cx, cz] of [[7.6, ROOM_DEPTH + 0.9], [15.4, ROOM_DEPTH + 0.9], [19.6, 5.6], [10, depth - 0.8]]) {
    spot("chat", { x: cx - 0.45, z: cz }, E); spot("chat", { x: cx + 0.45, z: cz }, W);
  }
  return { width: WIDTH, depth, furniture, spots, zones, desks };
}
