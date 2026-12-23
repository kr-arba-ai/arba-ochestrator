/** 사무실을 3D 로 볼지 2D 로 볼지. 기기마다 따로 기억한다. */
export type Dimension = "3d" | "2d";
const KEY = "agent-office.view";

export const savedDimension = (): Dimension | null => { const v = localStorage.getItem(KEY); return v === "2d" || v === "3d" ? v : null; };
export const saveDimension = (d: Dimension) => localStorage.setItem(KEY, d);

const WARM_UP = 2, WINDOW = 4, ENOUGH_FPS = 15, GAP = 1;
/** 화면이 버벅이는지 잰다. 처음 2초는 준비 시간으로 빼고, 이어지는 4초의 평균이 초당 15장보다 적으면 느린 것이다. */
export class FrameMeter {
  private seconds = 0;
  private frames = 0;
  /** 한 장 그릴 때마다 걸린 시간을 넣는다. 느리다고 판단한 순간에만 true. */
  add(dt: number): boolean {
    if (dt > GAP) { this.seconds = this.frames = 0; return false; }   // 다른 탭에 다녀온 것이지 느린 것이 아니다
    this.seconds += dt;
    if (this.seconds > WARM_UP) this.frames++;
    if (this.seconds < WARM_UP + WINDOW) return false;
    const slow = this.frames / WINDOW < ENOUGH_FPS;
    this.seconds = WARM_UP; this.frames = 0;
    return slow;
  }
}
