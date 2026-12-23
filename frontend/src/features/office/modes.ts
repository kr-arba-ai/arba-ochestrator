import { AgentWork } from "./sim/types";

/** 사람 상태를 화면에 적는 말과 색. 사무실, 조직도, 목록이 함께 쓴다. */
export const MODE: Record<AgentWork["mode"], [string, "neutral" | "work" | "wait" | "bad" | "good"]> = {
  free: ["쉬는 중", "neutral"], standby: ["순서를 기다리는 중", "neutral"], queued: ["앞의 일을 기다리는 중", "neutral"], working: ["작업 중", "work"], approval: ["결재 대기", "wait"], error: ["문제 발생", "bad"], done: ["방금 마침", "good"],
};
