import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, isRouteErrorResponse, RouterProvider, useRouteError } from "react-router-dom";
import { Login } from "./app/Login";
import { Shell } from "./app/Shell";
import "./app/theme";
import { ApiError } from "./shared/api";
import { useSession } from "./shared/session";
import { Button, Empty, Loaded, Notices } from "./shared/ui";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/features.css";

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } } });

const Office = lazy(() => import("./features/office/OfficePage")), Work = lazy(() => import("./features/work/WorkPage")), NewWork = lazy(() => import("./features/work/NewWorkPage"));
const RunPage = lazy(() => import("./features/work/RunPage")), Approvals = lazy(() => import("./features/approvals/ApprovalsPage")), Agents = lazy(() => import("./features/agents/AgentsPage"));
const Knowledge = lazy(() => import("./features/knowledge/KnowledgePage")), Insights = lazy(() => import("./features/insights/InsightsPage")), Admin = lazy(() => import("./features/admin/AdminPage"));

function RouteError() {
  const error = useRouteError(), missing = isRouteErrorResponse(error) && error.status === 404;
  return <Empty title={missing ? "없는 페이지입니다" : "화면에 문제가 생겼습니다"} action={<Button variant="primary" onClick={() => location.assign("/")}>사무실로 가기</Button>}>
    {missing ? "주소가 바뀌었거나 지워졌을 수 있습니다." : error instanceof Error ? error.message : ""}</Empty>;
}

const router = createBrowserRouter([{ element: <Shell />, errorElement: <RouteError />, children: [
  { path: "/", element: <Office /> }, { path: "/work", element: <Work /> }, { path: "/work/new", element: <NewWork /> }, { path: "/work/:id", element: <RunPage /> },
  { path: "/approvals", element: <Approvals /> }, { path: "/agents", element: <Agents /> }, { path: "/agents/:id", element: <Agents /> }, { path: "/knowledge", element: <Knowledge /> },
  { path: "/insights", element: <Insights /> }, { path: "/admin", element: <Admin /> }, { path: "/admin/:tab", element: <Admin /> },
] }]);

function App() {
  const session = useSession();
  useEffect(() => {
    const out = () => client.invalidateQueries({ queryKey: ["session"] });
    window.addEventListener("agent-office:logout", out);
    return () => window.removeEventListener("agent-office:logout", out);
  }, []);
  return <><Loaded query={session}>{(s) => (s.user ? <RouterProvider router={router} /> : <Login firstAdmin={s.needs_setup} />)}</Loaded><Notices /></>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={client}><App /></QueryClientProvider></StrictMode>);
