import { Look } from "../../shared/types";
import { lookOf } from "../office/scene/palette";

/** 사무실 캐릭터와 같은 색으로 그린 얼굴 그림. */
export function Avatar({ id, look, off, size = 44 }: { id: string; look: Look; off?: boolean; size?: number }) {
  const l = lookOf(id, look);
  return <svg className={`avatar ${off ? "off" : ""}`} width={size} height={size} viewBox="0 0 44 44" aria-hidden>
    <clipPath id={`a-${id}`}><circle cx="22" cy="22" r="22" /></clipPath><g clipPath={`url(#a-${id})`}><rect width="44" height="44" fill="var(--sunken)" />
      {l.style === "bob" && <rect x="10" y="12" width="24" height="19" rx="8" fill={l.hair} />}{l.style === "bun" && <circle cx="22" cy="6.5" r="4.5" fill={l.hair} />}
      <path d="M7 48c0-10 6-15 15-15s15 5 15 15z" fill={l.shirt} /><circle cx="22" cy="21" r="11" fill={l.skin} />
      {l.style === "curly" ? [[12, 15], [16, 10], [22, 8.5], [28, 10], [32, 15]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="4.6" fill={l.hair} />) : <path d="M10.6 20C10 12 15 8.5 22 8.5S34 12 33.4 20c-2-4.500-6-6-11.400-6s-9.400 1.500-11.400 6z" fill={l.hair} />}
      {l.style === "cap" && <rect x="20" y="13.500" width="17" height="3.200" rx="1.600" fill={l.hair} />}<circle cx="18" cy="22" r="1.400" fill="#20262d" /><circle cx="26" cy="22" r="1.400" fill="#20262d" /></g></svg>;
}
