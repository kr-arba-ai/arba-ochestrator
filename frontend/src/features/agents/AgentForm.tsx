import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useState } from "react";
import { api } from "../../shared/api";
import { Agent, AgentDetail, AgentKinds, Look, ModelOption } from "../../shared/types";
import { ask, Button, Field, Modal, Switch, TextArea, toast, toastError } from "../../shared/ui";
import { ago, duration, firstLine } from "../../shared/format";
import { HAIR_STYLES, HAIRS, lookOf, SHIRTS, SKINS } from "../office/scene/palette";
import { Avatar } from "./Avatar";
import { ModelPicker } from "./ModelPicker";

const CONFIG_LABEL: Record<string, [string, string?]> = {
  bin: ["실행 파일", "명령 이름이나 전체 경로"], base_url: ["서버 주소"], env_key: ["API 키 이름", ".env 에 적어 둔 이름입니다. 키 값은 여기에 적지 마세요"], price_in: ["입력 단가", "백만 토큰당 달러"], price_out: ["출력 단가", "백만 토큰당 달러"],
};

export function AgentForm({ agent, job, kinds, readOnly, onClose }: { agent?: Agent; job?: string; kinds: AgentKinds; readOnly: boolean; onClose: () => void }) {
  const client = useQueryClient(), first = Object.keys(kinds.kinds)[0], start = kinds.presets.find((p) => p.id === job);   // 조직도의 빈 자리에서 왔으면 그 직무로 시작
  const [form, setForm] = useState({ name: agent?.name ?? start?.name ?? "", kind: agent?.kind ?? first, role: agent?.role ?? start?.role ?? "", team: agent?.team ?? start?.team ?? kinds.teams[1], enabled: agent?.enabled ?? true, config: agent?.config ?? {}, look: agent?.look ?? {} as Look, owner: agent?.owner ?? "", monthly_usd: String(agent?.monthly_usd ?? 0) });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch })), config = (key: string, value: string) => set({ config: { ...form.config, [key]: value } });
  const kind = kinds.kinds[form.kind], options = useQuery({ queryKey: ["kind-options", form.kind], queryFn: () => api.get<{ models: ModelOption[]; efforts: string[]; live: boolean }>(`/agent-kinds/${form.kind}/options`), enabled: !!kind, staleTime: 300_000 });
  const detail = useQuery({ queryKey: ["agent", agent?.id], queryFn: () => api.get<AgentDetail>(`/agents/${agent!.id}`), enabled: !!agent });
  const done = (text: string) => { toast(text); client.invalidateQueries({ queryKey: ["office"] }); client.invalidateQueries({ queryKey: ["agent"] }); onClose(); };
  const save = useMutation({ mutationFn: () => { const body = { ...form, monthly_usd: Number(form.monthly_usd) }; return agent ? api.put(`/agents/${agent.id}`, body) : api.post("/agents", body); }, onSuccess: () => done(agent ? "저장했습니다" : `${form.name}이(가) 사무실에 왔습니다`), onError: toastError });
  const remove = useMutation({ mutationFn: () => api.delete(`/agents/${agent!.id}`), onSuccess: () => done("구성원을 지웠습니다"), onError: toastError });
  const release = useMutation({ mutationFn: () => api.post(`/agents/${agent!.id}/release`), onSuccess: () => done("정지를 풀었습니다"), onError: toastError });
  const confirmRemove = async () => { if (await ask({ title: `${agent!.name}을(를) 지울까요?`, text: "이전 버전의 명단에서도 함께 사라지며 되돌릴 수 없습니다. 지난 업무 기록은 남습니다.\n잠시 쉬게 하려면 지우지 말고 '일하는 중'을 꺼 주세요.", confirm: "지우기", danger: true })) remove.mutate(); };
  const preset = (id: string) => { const p = kinds.presets.find((x) => x.id === id); if (p) set({ role: p.role, team: p.team, name: form.name || p.name }); };
  const id = agent?.id ?? "new", look = lookOf(id, form.look), models = options.data?.models ?? kind?.models ?? [], chosen = models.find((m) => m.id === (form.config.model || kind?.defaults.model)), efforts = chosen?.efforts ?? options.data?.efforts ?? kind?.efforts ?? [];
  const modelHint = options.data && !options.data.live && kind?.group === "api" ? "API 키를 넣으면 계정에서 쓸 수 있는 목록을 직접 불러옵니다" : kind?.group === "cli" ? "기본은 프로그램에 설정된 모델입니다" : undefined;

  return <Modal wide title={agent ? agent.name : "구성원 추가"} onClose={onClose} footer={readOnly ? undefined : <>{agent && <Button variant="danger" className="push" busy={remove.isPending} onClick={confirmRemove}>지우기</Button>}<Button onClick={onClose}>취소</Button><Button variant="primary" type="submit" form="agent-form" busy={save.isPending}>저장</Button></>}>
    {agent?.hold_reason && <div className="note bad row hold"><span className="grow">{agent.hold_reason}</span>{!readOnly && <Button small busy={release.isPending} onClick={() => release.mutate()}>정지 풀기</Button>}</div>}
    <form id="agent-form" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}><fieldset disabled={readOnly} className="form plain">
      <Field label="이름">{(f) => <input id={f} required maxLength={40} value={form.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
      <Field label="팀">{(f) => <select id={f} value={form.team} onChange={(e) => set({ team: e.target.value })}>{[...new Set([...kinds.teams, form.team])].filter(Boolean).map((t) => <option key={t}>{t}</option>)}</select>}</Field>
      <Field label="종류" hint={agent ? "종류는 바꿀 수 없습니다. 바꾸려면 새로 추가해 주세요" : undefined}>{(f) => <select id={f} disabled={!!agent} value={form.kind} onChange={(e) => set({ kind: e.target.value, config: {} })}>{Object.entries(kinds.kinds).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}{!kind && <option value={form.kind}>{form.kind}</option>}</select>}</Field>
      <Field label="역할 틀에서 가져오기">{(f) => <select id={f} value="" onChange={(e) => preset(e.target.value)}><option value="">고르기</option>{kinds.presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
      <Field label="책임자" hint="문제가 생기면 확인할 사람입니다">{(f) => <input id={f} maxLength={60} value={form.owner} onChange={(e) => set({ owner: e.target.value })} />}</Field>
      <Field label="한 달 비용(달러, 0은 제한 없음)" hint="닿으면 다음 달까지 새 일을 맡지 않습니다">{(f) => <input id={f} type="number" required min={0} max={1000000} step="any" value={form.monthly_usd} onChange={(e) => set({ monthly_usd: e.target.value })} />}</Field>
      <Field label="역할" wide hint="이 구성원이 일할 때마다 함께 전달됩니다">{(f) => <TextArea id={f} minRows={4} maxLength={8000} value={form.role} onValue={(role) => set({ role })} />}</Field>
      {kind && <Field label="모델" hint={modelHint}>{(f) => <ModelPicker id={f} value={form.config.model ?? ""} models={models} fallback={kind.defaults.model} onPick={(model) => config("model", model)} />}</Field>}
      {kind && "effort" in kind.defaults && (efforts.length > 0 || form.config.effort) && <Field label="생각하는 정도">{(f) => <select id={f} value={form.config.effort ?? ""} onChange={(e) => config("effort", e.target.value)}><option value="">기본</option>{[...new Set([...efforts, form.config.effort ?? ""])].filter(Boolean).map((x) => <option key={x}>{x}</option>)}</select>}</Field>}
      {kind && <details className="wide"><summary>연결 설정</summary><div className="form" style={{ paddingTop: 12 }}>{Object.keys(kind.defaults).filter((k) => CONFIG_LABEL[k]).map((k) => <Field key={k} label={CONFIG_LABEL[k][0]} hint={CONFIG_LABEL[k][1]}>{(f) => <input id={f} value={form.config[k] ?? ""} placeholder={kind.defaults[k]} onChange={(e) => config(k, e.target.value)} />}</Field>)}</div></details>}
      <div className="wide looks"><Avatar id={id} look={form.look} size={76} /><div className="grow stack">
        <Swatches label="옷" colors={SHIRTS} value={look.shirt} onPick={(shirt) => set({ look: { ...look, shirt } })} /><Swatches label="머리색" colors={HAIRS} value={look.hair} onPick={(hair) => set({ look: { ...look, hair } })} /><Swatches label="피부" colors={SKINS} value={look.skin} onPick={(skin) => set({ look: { ...look, skin } })} />
        <label className="row"><span className="look-label">머리 모양</span><select value={look.style} onChange={(e) => set({ look: { ...look, style: e.target.value } })}>{HAIR_STYLES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label></div></div>
      <div className="wide"><Switch label="일하는 중" hint="끄면 사무실에서 자리를 비우고 새 일을 맡지 않습니다" checked={form.enabled} disabled={readOnly} onChange={(enabled) => set({ enabled })} /></div>
    </fieldset></form>
    {detail.data && detail.data.recent.length > 0 && <section className="recent-calls"><h3>최근에 한 일</h3><ul>{detail.data.recent.map((c) => <li key={c.id}>{c.task_id === "plan" ? <span className="grow">업무 계획 세우기</span> : <a href={`/work/${c.task_id}`} className="clip grow">{firstLine(c.goal ?? "지워진 업무")}</a>}<small className="num">{c.ok ? duration(c.duration_ms) : "실패"} · {ago(c.ts)}</small></li>)}</ul></section>}
  </Modal>;
}

const Swatches = ({ label, colors, value, onPick }: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) => <div className="row"><span className="look-label">{label}</span><span className="swatches" role="group" aria-label={label}>
  {colors.map((c, i) => <button type="button" key={c} aria-label={`${label} ${i + 1}`} aria-pressed={c === value} style={{ background: c }} onClick={() => onPick(c)} />)}</span></div>;
