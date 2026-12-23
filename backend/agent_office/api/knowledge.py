"""지식 저장소: 문서 보기, 넣기, 지우기, 검색."""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..container import Container
from .security import Admin, Operator, Viewer, office

router = APIRouter(prefix="/knowledge", tags=["지식"], dependencies=[Viewer])


class DocBody(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=1, max_length=2_000_000)
    path: str = Field("", max_length=300)


class FolderBody(BaseModel):
    folder: str = Field(min_length=1, max_length=500)


class OptionsBody(BaseModel):
    inject: bool
    k: int = Field(4, ge=1, le=20)


@router.get("")
async def list_docs(o: Container = Depends(office)):
    options = await o.settings.shared("rag", {})
    return {"docs": await o.docs.list(), "semantic": o.docs.has_vector and o.library.embedder.enabled,
            "options": {"inject": options.get("inject", True), "k": options.get("k", 4)}}


@router.get("/search")
async def search(q: str = Query(min_length=1, max_length=500), k: int = Query(8, ge=1, le=20), o: Container = Depends(office)):
    return await o.library.search(q, k)


@router.get("/docs/{doc_id}")
async def get_doc(doc_id: int, o: Container = Depends(office)):
    doc = await o.docs.get(doc_id)
    if not doc:
        raise HTTPException(404, "없는 문서입니다")
    return doc


@router.post("/docs", status_code=201)
async def add_doc(body: DocBody, user: dict = Operator, o: Container = Depends(office)):
    result = await o.library.add("doc", body.path or body.title, body.title, body.text)
    await o.audit.add(user["login"], "knowledge.add", str(result["id"]), {"title": await o.guard.clean(body.title), "changed": result["changed"]})
    return result


@router.post("/import")
async def import_folder(body: FolderBody, user: dict = Admin, o: Container = Depends(office)):
    """서버가 켜진 PC 의 폴더에서 .md 와 .txt 를 한꺼번에 넣는다."""
    result = await o.library.import_folder(body.folder)
    await o.audit.add(user["login"], "knowledge.import", body.folder, {"files": len(result["files"])})
    return result


@router.delete("/docs/{doc_id}")
async def delete_doc(doc_id: int, user: dict = Admin, o: Container = Depends(office)):
    doc = await o.docs.get(doc_id)
    if not doc or not await o.docs.delete(doc_id):
        raise HTTPException(404, "없는 문서입니다")
    await o.audit.add(user["login"], "knowledge.delete", str(doc_id), {"title": doc["title"]})
    return {"ok": True}


@router.put("/options")
async def set_options(body: OptionsBody, user: dict = Admin, o: Container = Depends(office)):
    await o.settings.set_shared("rag", {**await o.settings.shared("rag", {}), **body.model_dump()})
    await o.audit.add(user["login"], "knowledge.options", "", body.model_dump())
    return body
