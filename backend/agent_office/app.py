"""웹 서버 조립: API(/api), 실시간 스트림, 빌드된 화면 파일."""
import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import admin, agent_tools, agents, approvals, control, insights, knowledge, office_view, runs, session
from .config import LOOPBACK, Settings, load_settings
from .container import Container
from .engine.errors import Conflict, NotFound

log = logging.getLogger(__name__)
CLIENT_HEADER = "x-agent-office"   # 다른 웹사이트가 몰래 요청을 보내지 못하게, 화면이 항상 붙이는 헤더
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")


def create_app(config: Settings | None = None) -> FastAPI:
    config = config or load_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.office = Container(config)
        await app.state.office.open()
        yield
        await app.state.office.close()

    app = FastAPI(title="에이전트 오피스", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    _guard_requests(app, {*LOOPBACK, *config.allowed_hosts, *filter(None, [config.tailscale_host])})
    _explain_errors(app)

    api = APIRouter(prefix="/api")
    for module in (session, office_view, runs, control, approvals, agents, knowledge, insights, admin, agent_tools):
        api.include_router(module.router)

    @api.get("/health")
    async def health(request: Request):
        await request.app.state.office.db.value("SELECT 1")
        return {"ok": True}

    app.include_router(api)
    _serve_frontend(app, config)
    return app


def _guard_requests(app: FastAPI, hosts: set[str]) -> None:
    @app.middleware("http")
    async def check(request: Request, call_next):
        host = (request.url.hostname or "").strip("[]")
        if host not in hosts:
            return JSONResponse({"detail": f"허용되지 않은 주소입니다: {host} (.env 의 ALLOWED_HOSTS)"}, 421)
        if request.method not in SAFE_METHODS and CLIENT_HEADER not in request.headers:
            return JSONResponse({"detail": "화면에서 보낸 요청이 아닙니다"}, 403)
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        return response


def _explain_errors(app: FastAPI) -> None:
    def answer(status: int):
        async def handler(_: Request, e: Exception):
            return JSONResponse({"detail": str(e)}, status)
        return handler

    app.add_exception_handler(NotFound, answer(404))
    app.add_exception_handler(FileNotFoundError, answer(404))
    app.add_exception_handler(Conflict, answer(409))
    app.add_exception_handler(ValueError, answer(400))   # PlanError 와 입력값 오류

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, e: RequestValidationError):
        fields = ", ".join(".".join(str(p) for p in err["loc"][1:]) or "본문" for err in e.errors())
        return JSONResponse({"detail": f"입력값을 확인해 주세요: {fields}"}, 422)


def _serve_frontend(app: FastAPI, config: Settings) -> None:
    dist = config.frontend_dist
    if (dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def page(path: str):
        if path.startswith("api/"):
            return JSONResponse({"detail": "없는 주소입니다"}, 404)
        file = (dist / path).resolve()
        if path and dist.resolve() in file.parents and file.is_file():
            return FileResponse(file)
        if not (dist / "index.html").is_file():
            return JSONResponse({"detail": "화면 파일이 없습니다. frontend 폴더에서 npm run build 를 실행하세요"}, 503)
        return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})
