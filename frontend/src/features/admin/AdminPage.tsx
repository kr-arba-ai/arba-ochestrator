import { useNavigate, useParams } from "react-router-dom";
import { useCan } from "../../shared/session";
import { Empty, Page, Segments } from "../../shared/ui";
import { Audit } from "./Audit";
import { Rules } from "./Rules";
import { Tools } from "./Tools";
import { Users } from "./Users";
import "./admin.css";

const TABS = { rules: ["실행 규칙", Rules], tools: ["외부 도구", Tools], users: ["사용자", Users], audit: ["감사 기록", Audit] } as const;
type Tab = keyof typeof TABS;

export default function AdminPage() {
  const { tab } = useParams(), navigate = useNavigate(), can = useCan("admin"), now: Tab = tab && tab in TABS ? (tab as Tab) : "rules", Body = TABS[now][1];
  if (!can) return <Page title="관리"><Empty title="관리자만 볼 수 있습니다">권한이 필요하면 관리자에게 요청해 주세요.</Empty></Page>;
  return <Page title="관리"><Segments label="관리 항목" value={now} onChange={(t) => navigate(`/admin/${t}`)} options={(Object.keys(TABS) as Tab[]).map((t) => [t, TABS[t][0]])} /><Body /></Page>;
}
