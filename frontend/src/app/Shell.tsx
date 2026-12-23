import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, BookOpen, Building2, ClipboardList, LogOut, Moon, Settings2, Stamp, Sun, Users } from "lucide-react";
import { Suspense, useEffect } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { api } from "../shared/api";
import { connectLive, useLive } from "../shared/live";
import { useApprovals } from "../shared/queries";
import { useSession } from "../shared/session";
import { Button, Loading } from "../shared/ui";
import { HaltBanner, HaltButton } from "./Halt";
import { chooseTheme, useTheme } from "./theme";

const MENU = [
  { to: "/", label: "사무실", icon: Building2 }, { to: "/work", label: "업무", icon: ClipboardList }, { to: "/approvals", label: "결재", icon: Stamp },
  { to: "/agents", label: "구성원", icon: Users }, { to: "/knowledge", label: "지식", icon: BookOpen }, { to: "/insights", label: "현황", icon: BarChart3 }, { to: "/admin", label: "관리", icon: Settings2 },
];
const LINK_TEXT = { connecting: "서버에 연결하는 중", live: "실시간 연결됨", lost: "연결이 끊겨 다시 붙는 중" };

export function Shell() {
  const client = useQueryClient(), session = useSession().data, theme = useTheme((s) => s.theme), connection = useLive((s) => s.connection);
  const waiting = useApprovals("pending").data?.length ?? 0;
  useEffect(() => connectLive(client), [client]);
  useEffect(() => { document.title = waiting ? `(${waiting}) 에이전트 오피스` : "에이전트 오피스"; }, [waiting]);
  const logout = async () => { await api.delete("/session"); client.clear(); location.assign("/"); };
  return <div className="shell">
    <nav className="side" aria-label="주 메뉴">
      <div className="brand"><img src="/favicon.svg" alt="" />에이전트 오피스</div>
      {MENU.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === "/"}><Icon size={19} aria-hidden />{label}
        {to === "/approvals" && waiting > 0 && <span className="pip" aria-label={`대기 ${waiting}건`}>{waiting}</span>}</NavLink>)}
      <div className="side-foot">
        <HaltButton className="small" />
        <div className={`link-state ${connection}`} role="status"><i aria-hidden />{LINK_TEXT[connection]}</div>
        <div className="who"><span className="clip">{session?.user?.name}</span><span className="row" style={{ gap: 0 }}>
          <Button variant="quiet" small aria-label={theme === "dark" ? "밝은 화면으로" : "어두운 화면으로"} title={theme === "dark" ? "밝은 화면으로" : "어두운 화면으로"} icon={theme === "dark" ? <Sun size={17} /> : <Moon size={17} />} onClick={() => chooseTheme(theme === "dark" ? "light" : "dark")} />
          {session?.mode === "password" && <Button variant="quiet" small aria-label="로그아웃" title="로그아웃" icon={<LogOut size={17} />} onClick={logout} />}</span></div>
      </div>
    </nav>
    <div className="content"><HaltBanner /><main className="main"><Suspense fallback={<Loading />}><Outlet /></Suspense></main></div>
  </div>;
}
