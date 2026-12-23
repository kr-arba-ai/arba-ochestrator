-- 어긋난 값이 들어가지 못하게 막고, 기록이 쌓여도 느려지지 않게 한다.
-- public 표의 열은 그대로 두고 색인만 더한다(이전 버전이 같은 표를 쓴다).

-- 1. 이전 버전이 꺼지면서 '진행 중'으로 남은 업무를 실패로 닫는다. 하루 넘게 아무 기록이 없는 것만.
UPDATE public.tasks t SET status = 'failed'
 WHERE t.status IN ('running', 'waiting_approval') AND NOT EXISTS (SELECT 1 FROM office.runs r WHERE r.task_id = t.id)
   AND GREATEST(t.created_at, (SELECT max(e.ts) FROM public.events e WHERE e.task_id = t.id)) < now() - interval '1 day';

-- 2. 서로 이어진 자료가 끊기지 않게 한다. 구성원을 지우면(이전 버전에서 지워도) 프로필이 함께 지워진다.
DELETE FROM office.agent_profiles p WHERE NOT EXISTS (SELECT 1 FROM public.workers w WHERE w.id = p.worker_id);
ALTER TABLE office.agent_profiles
  ADD FOREIGN KEY (worker_id) REFERENCES public.workers(id) ON DELETE CASCADE,
  ADD CHECK (monthly_usd >= 0);
ALTER TABLE office.runs
  ADD FOREIGN KEY (task_id) REFERENCES public.tasks(id),
  ADD CHECK (status IN ('running', 'waiting_approval', 'done', 'failed', 'cancelled', 'paused'));
ALTER TABLE office.run_steps
  ADD CHECK (status IN ('pending', 'waiting_approval', 'queued', 'running', 'done', 'failed', 'cancelled', 'skipped', 'interrupted'));
ALTER TABLE office.approvals ADD FOREIGN KEY (task_id) REFERENCES office.runs(task_id);
ALTER TABLE office.schedules
  ADD CHECK (at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CHECK (cardinality(days) > 0 AND days <@ ARRAY[0, 1, 2, 3, 4, 5, 6]);

-- 3. 감사 기록은 덧붙이기만 할 수 있다. 프로그램에 잘못이 있어도 고치거나 지우지 못한다.
CREATE FUNCTION office.refuse_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '감사 기록은 고치거나 지울 수 없습니다';
END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON office.audit
  FOR EACH STATEMENT EXECUTE FUNCTION office.refuse_audit_change();

-- 4. 색인: 기간별 통계, 업무 목록, 결재, 내려받기.
CREATE INDEX tasks_created_idx ON public.tasks (created_at DESC, id DESC);
CREATE INDEX calls_ts_idx ON public.calls (ts);
CREATE INDEX events_tool_ts_idx ON public.events (ts) WHERE kind IN ('tool', 'tool_denied', 'approval', 'approval_result');
CREATE INDEX approvals_task_idx ON office.approvals (task_id, step_id);
CREATE INDEX audit_ts_idx ON office.audit (ts);
