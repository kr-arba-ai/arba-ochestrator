"""서버 시작. uvicorn 의 reload 는 쓰지 않는다(윈도우에서 하위 프로세스용 이벤트 루프가 바뀌어 CLI 실행이 안 된다)."""
import logging

import uvicorn

from agent_office.app import create_app
from agent_office.config import load_settings

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = load_settings()
    settings.validate()
    uvicorn.run(create_app(settings), host=settings.host, port=settings.port, access_log=False, timeout_graceful_shutdown=5)
