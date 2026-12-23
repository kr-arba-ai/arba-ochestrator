-- 기업용 통제: 책임자, 구성원별 월 한도, 자동 정지, 반복 업무.
ALTER TABLE office.agent_profiles
  ADD COLUMN owner TEXT NOT NULL DEFAULT '',
  ADD COLUMN monthly_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN hold_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN released_at TIMESTAMPTZ;

CREATE TABLE office.schedules (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT NOT NULL, steps JSONB NOT NULL,
  days INT[] NOT NULL, at_time TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_date DATE, last_task_id TEXT NOT NULL DEFAULT '', last_error TEXT NOT NULL DEFAULT '');
