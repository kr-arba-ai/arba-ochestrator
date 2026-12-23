import { useLayoutEffect, useRef, useState } from "react";

export interface Bar { label: string; value: number; detail: string }
const HEIGHT = 190, TOP = 14, BOTTOM = 24, LEFT = 40;

/** 눈금은 1, 2, 5 배수로 올림한다. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 4, 5, 10].map((m) => m * unit).find((n) => n >= max)!;
}

/** 날짜별 막대 하나짜리 차트. 막대에 올리거나 화살표 키로 옮기면 값이 보인다. */
export function BarChart({ bars, title, format }: { bars: Bar[]; title: string; format: (n: number) => string }) {
  const host = useRef<HTMLDivElement>(null), [width, setWidth] = useState(600), [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => { const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width)); o.observe(host.current!); return () => o.disconnect(); }, []);
  const max = niceMax(Math.max(0, ...bars.map((b) => b.value))), plot = HEIGHT - TOP - BOTTOM, slot = (width - LEFT) / bars.length, bar = Math.min(24, Math.max(3, slot - 2)), y = (v: number) => TOP + plot * (1 - v / max);
  const every = Math.ceil(bars.length / Math.max(2, Math.floor((width - LEFT) / 62))), tip = at === null ? null : bars[at];
  const key = (e: React.KeyboardEvent) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); setAt((i) => Math.max(0, Math.min(bars.length - 1, (i ?? bars.length - 1) + d))); } };
  return <figure className="chart" ref={host} onPointerLeave={() => setAt(null)}>
    <svg width={width} height={HEIGHT} role="img" aria-label={title} tabIndex={0} onKeyDown={key} onBlur={() => setAt(null)}>
      {[0, 0.5, 1].map((t) => <g key={t}><line x1={LEFT} x2={width} y1={y(max * t)} y2={y(max * t)} className={t ? "grid" : "base"} /><text x={LEFT - 8} y={y(max * t) + 4} textAnchor="end">{format(max * t)}</text></g>)}
      {bars.map((b, i) => { const x = LEFT + slot * i + (slot - bar) / 2, h = TOP + plot - y(b.value), r = Math.min(4, bar / 2, h); return <g key={b.label} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
        <rect x={LEFT + slot * i} y={0} width={slot} height={HEIGHT} fill="transparent" />
        {h > 0 && <path className={`mark ${at === i ? "on" : ""}`} d={`M${x} ${TOP + plot}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} />}
        {(bars.length - 1 - i) % every === 0 && <text x={i === bars.length - 1 && slot < 36 ? width : LEFT + slot * (i + 0.5)} y={HEIGHT - 6} textAnchor={i === bars.length - 1 && slot < 36 ? "end" : "middle"}>{b.label}</text>}</g>; })}</svg>
    {tip && at !== null && <div className="chart-tip" role="status" style={{ left: Math.max(70, Math.min(width - 70, LEFT + slot * (at + 0.5))), top: Math.max(0, y(tip.value) - 12) }}><b>{format(tip.value)}</b><span>{tip.detail}</span></div>}
  </figure>;
}
