import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { FormEvent, useState } from "react";
import { api } from "../../shared/api";
import { ROLE_LABEL, useSession } from "../../shared/session";
import { Role, User } from "../../shared/types";
import { Badge, Button, Empty, Field, Loaded, Modal, Switch, toast, toastError } from "../../shared/ui";

export function Users() {
  const session = useSession().data, query = useQuery({ queryKey: ["users"], queryFn: () => api.get<User[]>("/admin/users") }), [editing, setEditing] = useState<User | "new" | null>(null);
  if (session?.mode === "local") return <div className="card"><Empty title="지금은 이 PC에서만 쓰는 방식입니다">로그인 없이 이 PC에서만 열립니다. 여러 사람이 함께 쓰려면 .env 의 AUTH_MODE 를 password 로 바꾸고 서버를 다시 켜 주세요. 처음 접속할 때 관리자 계정을 만듭니다.</Empty></div>;
  return <Loaded query={query}>{(users) => <><div className="toolbar"><p className="muted">보기, 업무 지시·결재, 관리자 순서로 할 수 있는 일이 늘어납니다.</p><Button icon={<Plus size={16} />} onClick={() => setEditing("new")}>사용자 추가</Button></div>
    <div className="card list">{users.map((u) => <button type="button" key={u.id} className="list-row" onClick={() => setEditing(u)}><span className="grow"><b>{u.name}</b> <small>{u.login}</small></span>{!u.active && <Badge tone="neutral">막아 둠</Badge>}<small>{ROLE_LABEL[u.role]}</small></button>)}</div>
    {editing && <UserForm user={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}</>}</Loaded>;
}

function UserForm({ user, onClose }: { user?: User; onClose: () => void }) {
  const [f, setF] = useState({ login: user?.login ?? "", name: user?.name ?? "", role: user?.role ?? ("operator" as Role), active: user?.active ?? true, password: "" }), client = useQueryClient();
  const save = useMutation({ mutationFn: () => (user ? api.patch(`/admin/users/${user.id}`, { name: f.name, role: f.role, active: f.active, ...(f.password && { password: f.password }) }) : api.post("/admin/users", { login: f.login, name: f.name, role: f.role, password: f.password })),
    onSuccess: () => { toast("저장했습니다"); client.invalidateQueries({ queryKey: ["users"] }); onClose(); }, onError: toastError });
  return <Modal title={user?.name ?? "사용자 추가"} onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" type="submit" form="user-form" busy={save.isPending}>저장</Button></>}><form id="user-form" className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
    <Field label="아이디">{(id) => <input id={id} required disabled={!!user} pattern="[A-Za-z0-9._\-]{2,50}" autoComplete="off" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} />}</Field><Field label="이름">{(id) => <input id={id} required maxLength={50} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
    <Field label="할 수 있는 일">{(id) => <select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{Object.entries(ROLE_LABEL).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field>
    <Field label={user ? "새 비밀번호" : "비밀번호"} hint={user ? "바꿀 때만 적어 주세요. 10자 이상" : "10자 이상"}>{(id) => <input id={id} type="password" autoComplete="new-password" required={!user} minLength={10} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
    {user && <Switch label="로그인할 수 있음" checked={f.active} onChange={(active) => setF({ ...f, active })} />}</form></Modal>;
}
