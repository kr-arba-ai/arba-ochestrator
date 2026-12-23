export interface Point { x: number; z: number }

/** 캐릭터가 하고 있는 몸짓. 그리는 쪽(scene/person.ts)은 이것만 보고 움직인다. */
export type Pose = "stand" | "walk" | "sit" | "type" | "raise" | "cheer" | "slump" | "read" | "drink" | "talk" | "play" | "water";
export type Prop = "cup" | "folder" | "book" | "can" | "paddle" | null;

export type SpotKind =
  | "desk" | "meeting" | "library" | "coffee" | "cafe" | "sofa" | "window" | "plant" | "pingpong" | "chat" | "approval";

/** 설 수 있는(앉을 수 있는) 자리. approach 까지는 길찾기로 가고, 거기서 pos 로 한 걸음 들어간다. */
export interface Spot { id: string; kind: SpotKind; approach: Point; pos: Point; facing: number; seatHeight: number }

export type FurnitureType =
  | "desk" | "leadDesk" | "bossDesk" | "meetingTable" | "chair" | "cafeTable" | "stool" | "sofa" | "coffeeBar" | "shelf" | "plant" | "pingpong"
  | "rug" | "whiteboard" | "cooler" | "printer" | "fridge" | "lamp" | "coffeeTable" | "partition";
/** x, z 는 가운데. rot 은 라디안(0 이면 앞면이 +z 쪽). w, d 는 회전하기 전 크기. */
export interface Furniture { type: FurnitureType; x: number; z: number; rot: number; w: number; d: number; tint?: string; owner?: string }

export interface Zone { id: "lead" | "meeting" | "library" | "cafe" | "lounge" | "approval" | `team:${string}`; label: string; x: number; z: number }

export interface Layout {
  width: number; depth: number;
  furniture: Furniture[]; spots: Spot[]; zones: Zone[];
  desks: Record<string, string>;   // 구성원 id -> 책상 자리 id
}

/** 지금 하는 일. 서버 이벤트에서 만들어진다(activity.ts). */
export type WorkMode = "free" | "standby" | "queued" | "working" | "approval" | "error" | "done";
export interface AgentWork {
  mode: WorkMode; taskId: string; stepId: string; instruction: string;
  tool: string; toolAt: number;      // 마지막으로 쓴 도구와 그 시각(초)
  say: string; sayAt: number;        // 말풍선에 띄울 글
  since: number;                     // 이 상태가 된 시각(초)
}
