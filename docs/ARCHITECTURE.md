# 구조

서버 하나가 API 와 빌드된 화면을 함께 내보냅니다. 진행 상황은 모두 `events` 표에 먼저 저장되고, 화면은 그 이벤트를 실시간(SSE)으로 받아 그립니다. 그래서 새로고침하거나 서버를 다시 켜도 같은 모습이 복원됩니다.

## 백엔드 `backend/agent_office`

| 폴더 | 맡은 일 |
|---|---|
| `api/` | 주소별 입구. 입력 확인과 권한 검사만 하고 일은 아래 층에 넘긴다 |
| `engine/` | 업무 실행. `service` 시작·중지·재개, `executor` 단계 순서, `step` 단계 하나, `approvals` 결재, `planner` 계획, `scheduler` 반복 업무, `budget` 월 한도, `knowledge_door` 일하는 중인 Claude Code 에게 여는 지식 검색(MCP, 실행마다 새 열쇠), `reporter` 이벤트 |
| `domain/` | 계획 검사, 실행 규칙, 역할 틀. DB 나 네트워크를 쓰지 않는다 |
| `providers/` | `models` 고를 수 있는 모델 목록, 모델별 연결. `cli` 구독 프로그램, `api` 로컬과 API 모델, `toolbox` 도구, `registry` 종류 목록 |
| `knowledge/` | 문서 나누기, 한국어 단어 검색, 의미 검색(선택) |
| `guard/` | 개인정보와 비밀값 가리기 |
| `db/` | 연결, 스키마, 표별 저장소. SQL 은 여기에만 있다 |

`container.py` 가 부품을 조립하고 `app.py` 가 서버를 만듭니다.

### DB

`public` 의 표는 이전 버전과 함께 씁니다. 열과 자료형은 바꾸지 않고, 필요하면 색인만 더합니다. 새로 필요한 것은 `office` 스키마에만 둡니다. 스키마 파일은 `db/migrations` 에 있고 서버가 켜질 때 적용됩니다.

### 이벤트

| 종류 | 보내는 쪽 | 뜻 |
|---|---|---|
| `run` | supervisor | 업무 시작 또는 재개 |
| `handoff` | supervisor | 단계를 담당에게 맡김 |
| `queued` | 담당 | 다른 일을 하느라 차례를 기다림 |
| `status` | 담당 | 작업 중, 끝남, 오류 |
| `tool`, `tool_denied` | 담당 | 도구 사용, 규칙으로 막힘 |
| `rag` | 담당 | 관련 자료를 찾음 |
| `approval`, `approval_result` | 담당 | 결재 요청과 결과 |
| `verify` | 담당 | 통과 확인 결과 |
| `message` | 담당 | 답변 |
| `guard`, `warning` | 담당 | 가린 정보, 주의할 점 |
| `step`, `done` | 담당, supervisor | 단계 끝, 업무 끝 |

## 프론트엔드 `frontend/src`

| 폴더 | 맡은 일 |
|---|---|
| `app/` | 틀, 메뉴, 로그인, 밝기 |
| `shared/` | 서버 통신, 실시간 수신, 공용 부품, 자료 모양(`types.ts`) |
| `features/office/sim/` | 누가 어디서 무엇을 하는지 계산. 화면 없이 시험할 수 있다 |
| `features/office/scene/` | 계산 결과를 그린다. `stage` 는 3D(three.js), `flat` 은 저사양용 2D, 둘의 약속은 `view`, 고른 화면 기억과 느린 기기 판단은 `dimension`, 프레임 조절은 `pace` |
| `features/office/panels/` | 입력칸과 옆 패널 |
| `features/work, approvals, agents, knowledge, insights, admin/` | 메뉴별 화면 |

`sim/activity.ts` 가 이벤트를 사람별 상태로 바꾸고, `sim/simulation.ts` 가 상태에 맞는 자리와 동작을 정합니다. 다시보기는 저장된 이벤트를 같은 계산에 다시 흘려보내는 방식입니다.

## 자주 하는 수정

| 하고 싶은 일 | 시작할 파일 |
|---|---|
| 전체 멈춤, 자동 정지 | `engine/service.py` 의 `halt`, `engine/step.py` 의 `_hold_if_failing` |
| 내려받기 항목 | `api/control.py` |
| 모델 종류 추가 | `providers/registry.py` |
| 도구 추가 | `providers/toolbox.py`, 화면 이름은 `sim/activity.ts` |
| 사무실 배치 변경 | `sim/layout.ts` |
| 이벤트 추가 | `engine/reporter.py`, `sim/activity.ts`, `shared/live.ts` |
| 색과 글꼴 | `styles/tokens.css` |
