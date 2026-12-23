import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderInput, Plus, Search, Trash2 } from "lucide-react";
import { FormEvent, useDeferredValue, useState } from "react";
import { api, query as params } from "../../shared/api";
import { ago, compact } from "../../shared/format";
import { useCan } from "../../shared/session";
import { KnowledgeDoc, KnowledgeHit } from "../../shared/types";
import { ask, Button, Empty, Field, Loaded, Modal, Page, RichText, Switch, TextArea, toast, toastError } from "../../shared/ui";

interface Shelf { docs: KnowledgeDoc[]; semantic: boolean; options: { inject: boolean; k: number } }
const SOURCE: Record<string, string> = { doc: "문서", wiki: "위키", answer: "지난 답변", task: "지난 업무" };

export default function KnowledgePage() {
  const shelf = useQuery({ queryKey: ["knowledge"], queryFn: () => api.get<Shelf>("/knowledge") }), client = useQueryClient(), canAdd = useCan("operator"), canAdmin = useCan("admin");
  const [text, setText] = useState(""), search = useDeferredValue(text.trim()), [open, setOpen] = useState<number | null>(null), [adding, setAdding] = useState<"doc" | "folder" | null>(null);
  const hits = useQuery({ queryKey: ["knowledge", "search", search], queryFn: () => api.get<KnowledgeHit[]>(`/knowledge/search${params({ q: search })}`), enabled: !!search, placeholderData: (old) => old });
  const options = useMutation({ mutationFn: (o: Shelf["options"]) => api.put("/knowledge/options", o), onSuccess: () => { client.invalidateQueries({ queryKey: ["knowledge"] }); toast("저장했습니다"); }, onError: toastError });
  return <Page title="지식" lead="에이전트가 일할 때 찾아보는 사내 자료입니다." actions={<>{canAdmin && <Button icon={<FolderInput size={16} />} onClick={() => setAdding("folder")}>폴더에서 넣기</Button>}{canAdd && <Button variant="primary" icon={<Plus size={17} />} onClick={() => setAdding("doc")}>문서 추가</Button>}</>}>
    <Loaded query={shelf}>{({ docs, semantic, options: o }) => <>
      <div className="toolbar"><label className="search wide-search"><Search size={16} aria-hidden /><input type="search" aria-label="자료 찾기" placeholder="에이전트가 찾는 방식 그대로 찾아보기" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <Switch label="관련 자료를 자동으로 붙이기" checked={o.inject} disabled={!canAdmin || options.isPending} onChange={(inject) => options.mutate({ ...o, inject })} /></div>
      {!semantic && <p className="hint">지금은 낱말이 겹치는 자료를 찾습니다. 뜻이 비슷한 자료까지 찾으려면 설명서의 의미 검색 설치를 따라 해 주세요.</p>}
      {search ? <Loaded query={hits}>{(list) => list.length ? <div className="card list">{list.map((h, i) => <button type="button" key={i} className="list-row work-row" onClick={() => setOpen(h.doc_id)}><span className="grow"><b className="clip">{h.title}</b><small className="hit">{h.text}</small></span><small>{h.relevant ? "자동으로 붙음" : "관련 적음"}</small></button>)}</div> : <Empty title="찾은 자료가 없습니다">다른 낱말로 찾아 보세요.</Empty>}</Loaded>
        : docs.length ? <div className="card list">{docs.map((d) => <button type="button" key={d.id} className="list-row work-row" onClick={() => setOpen(d.id)}><span className="grow"><b className="clip">{d.title}</b><small className="clip">{SOURCE[d.source] ?? d.source} · {compact(d.chars)}자 · {ago(d.ts)}</small></span></button>)}</div>
          : <Empty title="아직 자료가 없습니다">사규, 업무 안내서 같은 문서를 넣어 두면 에이전트가 참고합니다.</Empty>}
      {open !== null && <DocView id={open} canDelete={canAdmin} onClose={() => setOpen(null)} />}
      {adding === "doc" && <AddDoc onClose={() => setAdding(null)} />}{adding === "folder" && <AddFolder onClose={() => setAdding(null)} />}</>}</Loaded></Page>;
}

function DocView({ id, canDelete, onClose }: { id: number; canDelete: boolean; onClose: () => void }) {
  const doc = useQuery({ queryKey: ["knowledge", "doc", id], queryFn: () => api.get<{ title: string; content: string; path: string }>(`/knowledge/docs/${id}`) }), client = useQueryClient();
  const remove = useMutation({ mutationFn: () => api.delete(`/knowledge/docs/${id}`), onSuccess: () => { toast("문서를 지웠습니다"); client.invalidateQueries({ queryKey: ["knowledge"] }); onClose(); }, onError: toastError });
  const confirm = async () => { if (await ask({ title: "문서를 지울까요?", text: "이전 버전에서도 함께 사라지며 되돌릴 수 없습니다.", confirm: "지우기", danger: true })) remove.mutate(); };
  return <Modal wide title={doc.data?.title ?? "문서"} onClose={onClose} footer={canDelete && <Button variant="danger" className="push" icon={<Trash2 size={16} />} busy={remove.isPending} onClick={confirm}>지우기</Button>}><Loaded query={doc}>{(d) => <RichText text={d.content} />}</Loaded></Modal>;
}

function AddDoc({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState(""), [text, setText] = useState(""), client = useQueryClient();
  const add = useMutation({ mutationFn: () => api.post<{ changed: boolean }>("/knowledge/docs", { title, text }), onSuccess: (r) => { toast(r.changed ? "문서를 넣었습니다" : "이미 같은 내용의 문서가 있습니다"); client.invalidateQueries({ queryKey: ["knowledge"] }); onClose(); }, onError: toastError });
  const pick = async (file?: File) => { if (!file) return; setText(await file.text()); if (!title) setTitle(file.name.replace(/\.[^.]+$/, "")); };
  return <Modal wide title="문서 추가" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" type="submit" form="add-doc" busy={add.isPending}>넣기</Button></>}>
    <form id="add-doc" className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate(); }}>
      <Field label="파일에서 가져오기" hint=".md 와 .txt 파일">{(id) => <input id={id} type="file" accept=".md,.txt,text/plain,text/markdown" onChange={(e) => pick(e.target.files?.[0])} />}</Field>
      <Field label="제목" hint="제목이 같으면 있던 문서를 새 내용으로 바꿉니다">{(id) => <input id={id} required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
      <Field label="내용">{(id) => <TextArea id={id} required minRows={8} value={text} onValue={setText} />}</Field></form></Modal>;
}

function AddFolder({ onClose }: { onClose: () => void }) {
  const [folder, setFolder] = useState(""), client = useQueryClient();
  const add = useMutation({ mutationFn: () => api.post<{ files: { path: string; changed: boolean }[]; skipped: string[] }>("/knowledge/import", { folder }), onSuccess: () => client.invalidateQueries({ queryKey: ["knowledge"] }), onError: toastError });
  return <Modal title="폴더에서 넣기" onClose={onClose} footer={add.data ? <Button variant="primary" onClick={onClose}>닫기</Button> : <><Button onClick={onClose}>취소</Button><Button variant="primary" type="submit" form="add-folder" busy={add.isPending}>넣기</Button></>}>
    {add.data ? <div className="stack"><p>문서 {add.data.files.length}개를 확인했고, 그중 {add.data.files.filter((f) => f.changed).length}개를 새로 넣거나 바꿨습니다.</p>{add.data.skipped.length > 0 && <p className="note">{add.data.skipped.join("\n")}</p>}</div>
      : <form id="add-folder" onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate(); }}><Field label="서버가 켜진 PC의 폴더 경로" hint="폴더 안의 .md 와 .txt 를 모두 넣습니다">{(id) => <input id={id} className="mono" required placeholder="C:\문서\사규" value={folder} onChange={(e) => setFolder(e.target.value)} />}</Field></form>}</Modal>;
}
