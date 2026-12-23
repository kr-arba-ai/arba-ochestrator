import { Look } from "../../../shared/types";
import { LEAD } from "../sim/layout";
import { OfficeSimulation } from "../sim/simulation";
import { Layout, WorkMode } from "../sim/types";

// 3D(stage.ts)와 2D(flat.ts)가 함께 지키는 약속. 움직임(sim)은 같고 그리는 방법만 다르다.

export interface Resident { id: string; look: Look; online: boolean }
export interface ScreenPlace { x: number; y: number; visible: boolean }
export interface ViewOptions {
  layout: Layout; residents: Resident[]; simulation: OfficeSimulation; theme: "light" | "dark"; still: boolean;
  onPick: (id: string | null) => void;
  /** 그릴 때마다, 머리 위 이름표가 놓일 화면 좌표를 알려 준다. */
  onFrame: (place: (id: string) => ScreenPlace | null, zoom: number) => void;
  /** 이 기기에는 버거울 때 부른다. */
  onSlow: () => void;
}
export interface OfficeView {
  setInset(right: number, bottom: number): void;
  setShown(ids: Set<string> | null): void;
  setSelected(id: string | null): void;
  setBoard(lines: { text: string; note: string }[]): void;
  /** 1초에 많아야 몇 번 그릴지. */
  setFps(fps: number): void;
  zoomBy(factor: number): void;
  reset(): void;
  follow(id: string | null): void;
  dispose(): void;
}

/** 발밑 고리 색. */
export const RING: Partial<Record<WorkMode, number>> = { working: 0x2f7be6, approval: 0xf0a52e, error: 0xe0483f, queued: 0x8d99a6, standby: 0x8d99a6 };

export const residentsOf = (agents: { id: string; look: Look; health: { ok: boolean } }[]): Resident[] => [
  { id: LEAD, look: { shirt: "#22436b", hair: "#2b2320", skin: "#eabf9a", style: "short" }, online: true },
  ...agents.map((a) => ({ id: a.id, look: a.look, online: a.health.ok })),
];
