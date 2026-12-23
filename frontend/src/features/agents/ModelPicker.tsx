import { useState } from "react";
import { ModelOption } from "../../shared/types";

const CUSTOM = "__custom";

/** 모델 고르기. 목록 전체를 보여 주고, 목록에 없는 이름은 직접 적을 수 있다. */
export function ModelPicker({ id, value, models, fallback, onPick }: { id: string; value: string; models: ModelOption[]; fallback: string; onPick: (model: string) => void }) {
  const [typing, setTyping] = useState(false), listed = models.some((m) => m.id === value);
  const option = (m: ModelOption) => <option key={m.id} value={m.id}>{m.name === m.id ? m.id : `${m.name} (${m.id})`}</option>;
  const now = models.filter((m) => !m.old), old = models.filter((m) => m.old);
  return <>
    <select id={id} value={typing ? CUSTOM : value} onChange={(e) => { const custom = e.target.value === CUSTOM; setTyping(custom); if (!custom) onPick(e.target.value); }}>
      <option value="">{fallback ? `기본 (${fallback})` : "기본"}</option>
      {value && !listed && <option value={value}>{value} (목록에 없음)</option>}
      {old.length ? <><optgroup label="최신 모델">{now.map(option)}</optgroup><optgroup label="이전 모델">{old.map(option)}</optgroup></> : now.map(option)}
      <option value={CUSTOM}>직접 입력</option>
    </select>
    {typing && <input aria-label="모델 이름 직접 입력" autoFocus maxLength={100} value={value} placeholder="모델 이름" onChange={(e) => onPick(e.target.value.trim())} />}
  </>;
}
