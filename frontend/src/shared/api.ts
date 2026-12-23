/** 서버 호출 한 곳. 오류는 서버가 준 한국어 설명을 담은 ApiError 로 던진다. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method, credentials: "same-origin",
      headers: { "x-agent-office": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인해 주세요");
  }
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 서버 앞단이 준 HTML 오류 */ }
  if (!response.ok) {
    if (response.status === 401 && path !== "/session") window.dispatchEvent(new Event("agent-office:logout"));
    throw new ApiError(response.status, detailOf(data) ?? `요청을 처리하지 못했습니다 (${response.status})`);
  }
  return data as T;
}

/** 입력 검사 오류는 [{loc, msg}] 로 온다. */
function detailOf(data: unknown): string | null {
  const detail = (data as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map((d) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`).join("\n");
  return null;
}

export const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
  return search.size ? `?${search}` : "";
};

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};
