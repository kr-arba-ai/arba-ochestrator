import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useState } from "react";
import { api } from "../shared/api";
import { Button, errorText, Field } from "../shared/ui";

/** 계정 로그인(AUTH_MODE=password). 관리자가 아직 없으면 첫 관리자를 만든다. */
export function Login({ firstAdmin }: { firstAdmin: boolean }) {
  const client = useQueryClient();
  const [login, setLogin] = useState(""), [name, setName] = useState(""), [password, setPassword] = useState("");
  const enter = useMutation({
    mutationFn: () => api.post(firstAdmin ? "/session/setup" : "/session", firstAdmin ? { login, name, password } : { login, password }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["session"] }),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); enter.mutate(); };
  return <main className="login"><form className="card" onSubmit={submit}>
    <div className="brand"><img src="/favicon.svg" alt="" />에이전트 오피스</div>
    {firstAdmin && <p className="muted">처음 쓰는 서버입니다. 관리자 계정을 만들어 주세요.</p>}
    <Field label="아이디">{(id) => <input id={id} autoComplete="username" required value={login} onChange={(e) => setLogin(e.target.value)} />}</Field>
    {firstAdmin && <Field label="이름">{(id) => <input id={id} autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
    <Field label="비밀번호" hint={firstAdmin ? "10자 이상" : undefined}>{(id) => <input id={id} type="password" minLength={firstAdmin ? 10 : undefined} autoComplete={firstAdmin ? "new-password" : "current-password"} required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
    {enter.error && <p className="note bad" role="alert">{errorText(enter.error)}</p>}
    <Button type="submit" variant="primary" busy={enter.isPending}>{firstAdmin ? "관리자 만들기" : "로그인"}</Button>
  </form></main>;
}
