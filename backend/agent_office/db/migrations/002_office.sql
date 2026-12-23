-- 새 버전 전용 정보. 전부 office 스키마 안에만 둔다.
CREATE TABLE office.users (
  id BIGSERIAL PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'operator', 'admin')),
  password_hash TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE office.logins (
  token_hash TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES office.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL);

CREATE TABLE office.audit (
  id BIGSERIAL PRIMARY KEY, ts TIMESTAMPTZ NOT NULL DEFAULT now(), actor TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', detail JSONB NOT NULL DEFAULT '{}');

CREATE TABLE office.runs (
  task_id TEXT PRIMARY KEY, status TEXT NOT NULL, requested_by TEXT NOT NULL, continue_from TEXT,
  error TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ);
CREATE INDEX runs_status_idx ON office.runs(status);
CREATE TABLE office.run_steps (
  task_id TEXT NOT NULL REFERENCES office.runs(task_id) ON DELETE CASCADE, step_id TEXT NOT NULL, seq INT NOT NULL,
  spec JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempt INT NOT NULL DEFAULT 0,
  result TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ,
  PRIMARY KEY (task_id, step_id));

CREATE TABLE office.approvals (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL, step_id TEXT NOT NULL DEFAULT '', worker_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('step', 'tool')), title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  requested_by TEXT NOT NULL DEFAULT '', requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by TEXT, decided_at TIMESTAMPTZ, comment TEXT NOT NULL DEFAULT '');
CREATE INDEX approvals_status_idx ON office.approvals(status, requested_at);

CREATE TABLE office.drafts (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', steps JSONB NOT NULL DEFAULT '[]',
  layout JSONB NOT NULL DEFAULT '{}', updated_by TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE office.agent_profiles (
  worker_id TEXT PRIMARY KEY, team TEXT NOT NULL DEFAULT '', look JSONB NOT NULL DEFAULT '{}');
CREATE TABLE office.settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);
