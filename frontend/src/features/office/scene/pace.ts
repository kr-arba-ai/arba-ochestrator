/** 1초에 몇 번 그릴지. 기기마다 따로 기억한다. */
export const FPS_CHOICES = [15, 30, 45, 60], MAX_FPS = 60;
const KEY = "agent-office.fps";

export const savedFps = (): number => { const n = Number(localStorage.getItem(KEY)); return FPS_CHOICES.includes(n) ? n : MAX_FPS; };
export const saveFps = (fps: number) => localStorage.setItem(KEY, String(fps));

const EARLY = 0.001;   // 화면 주사율과 딱 맞을 때 아슬아슬하게 한 번씩 건너뛰지 않게 한다
/** 그릴 차례인지 알려 준다. 주사율이 나누어떨어지지 않아도 평균 횟수가 맞도록 다음 차례를 쌓아 간다. */
export class Pacer {
  private due = 0;
  ready(now: number, interval: number): boolean {
    if (now < this.due - EARLY) return false;
    this.due = now - this.due > interval ? now + interval : this.due + interval;   // 오래 쉬었으면 밀린 차례를 버린다
    return true;
  }
}
