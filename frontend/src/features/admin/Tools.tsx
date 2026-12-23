import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { FormEvent, useState } from "react";
import { api } from "../../shared/api";
import { ask, Badge, Button, Empty, Field, Loaded, Modal, Switch, toast, toastError } from "../../shared/ui";

interface Server { id: string; command: string; args: string[]; env_keys: string[]; env: Record<string, string>; enabled: boolean; exclusive: boolean }
const BLANK: Server = { id: "", command: "", args: [], env_keys: [], env: {}, enabled: true, exclusive: false };

/** 외부 도구 서버(MCP). */
export function Tools() {
  const query = useQuery({ queryKey: ["tools"], queryFn: () => api.get<Server[]>("/admin/tools") }), client = useQueryClient(), [editing, setEditing] = useState<number | null>(null);
  const save = useMutation({ mutationFn: (servers: Server[]) => api.put("/admin/tools", servers), onSuccess: () => { client.invalidateQueries({ queryKey: ["tools"] }); toast("저장했습니다"); setEditing(null); }, onError: toastError });
  const check = useMutation({ mutationFn: (s: Server) => api.post<{ ok: boolean; tools: string[]; error: string }>("/admin/tools/check", s), onSuccess: (r) => toast(r.ok ? `도구 ${r.tools.length}개: ${r.tools.join(", ")}` : r.error, r.ok ? "good" : "bad"), onError: toastError });
  return <Loaded query={query}>{(servers) => <>
    <div className="toolbar"><p className="muted">로컬 모델과 API 구성원에게 도구를 더해 주는 MCP 서버입니다. 구독 프로그램은 자체 설정을 씁니다.</p><Button icon={<Plus size={16} />} onClick={() => setEditing(servers.length)}>서버 추가</Button></div>
    {servers.length ? <div className="card list">{servers.map((s, i) => <div key={s.id} className="list-row wrap"><span className="grow"><b>{s.id}</b> {s.enabled ? <Badge tone="good">켜짐</Badge> : <Badge tone="neutral">꺼짐</Badge>}<small className="mono clip" style={{ display: "block" }}>{[s.command, ...s.args].join(" ")}</small></span>
      <Button small busy={check.isPending && check.variables?.id === s.id} onClick={() => check.mutate(s)}>연결 확인</Button><Button small onClick={() => setEditing(i)}>고치기</Button></div>)}</div> : <div className="card"><Empty title="연결한 외부 도구가 없습니다" /></div>}
    {editing !== null && <Editor server={servers[editing] ?? BLANK} busy={save.isPending} onClose={() => setEditing(null)} onSave={(s) => save.mutate(editing < servers.length ? servers.map((x, i) => (i === editing ? s : x)) : [...servers, s])}
      onRemove={editing < servers.length ? async () => { if (await ask({ title: "이 도구 서버를 뺄까요?", text: "이전 버전에서도 함께 빠집니다.", confirm: "빼기", danger: true })) save.mutate(servers.filter((_, i) => i !== editing)); } : undefined} />}</>}</Loaded>;
}

function Editor({ server, busy, onSave, onRemove, onClose }: { server: Server; busy: boolean; onSave: (s: Server) => void; onRemove?: () => void; onClose: () => void }) {
  const [s, setS] = useState(server), [args, setArgs] = useState(server.args.join("\n")), [keys, setKeys] = useState(server.env_keys.join("\n")), split = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);
  return <Modal title={server.id || "서버 추가"} onClose={onClose} footer={<>{onRemove && <Button variant="danger" className="push" onClick={onRemove}>빼기</Button>}<Button onClick={onClose}>취소</Button><Button variant="primary" type="submit" form="tool-form" busy={busy}>저장</Button></>}>
    <form id="tool-form" className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ ...s, args: split(args), env_keys: split(keys) }); }}>
      <Field label="이름" hint="영문 소문자, 숫자, -">{(id) => <input id={id} required pattern="[a-z0-9\-]+" value={s.id} onChange={(e) => setS({ ...s, id: e.target.value })} />}</Field>
      <Field label="실행 명령" hint="저장하면 이 PC에서 실행됩니다. 믿을 수 있는 서버만 넣어 주세요">{(id) => <input id={id} className="mono" required placeholder="npx" value={s.command} onChange={(e) => setS({ ...s, command: e.target.value })} />}</Field>
      <Field label="인자" hint="한 줄에 하나씩">{(id) => <textarea id={id} className="mono" rows={3} value={args} onChange={(e) => setArgs(e.target.value)} />}</Field>
      <Field label="넘겨줄 비밀값 이름" hint=".env 에 적어 둔 이름을 한 줄에 하나씩. 값은 적지 마세요">{(id) => <textarea id={id} className="mono" rows={2} value={keys} onChange={(e) => setKeys(e.target.value)} />}</Field>
      <Switch label="켜기" checked={s.enabled} onChange={(enabled) => setS({ ...s, enabled })} /><Switch label="한 번에 한 단계만 쓰기" hint="브라우저처럼 함께 쓰면 안 되는 도구일 때 켭니다" checked={s.exclusive} onChange={(exclusive) => setS({ ...s, exclusive })} /></form></Modal>;
}
