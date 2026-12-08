/**
 * Server-rendered SVG charts for the Workshop Performance Report (no chart
 * library: nothing to download, prints sharply in the PDF view).
 *
 * Colours come from CSS variables (--series-1..5), defined once in the
 * stylesheet for light mode, so every chart uses the same fixed order.
 * Hover: every mark has a native tooltip (<title>). Months without data show
 * a "Pending" marker instead of a zero bar.
 */

import type { ReactNode } from "react";
import { monthLabel } from "@/lib/wpr";

export interface Series {
  key: string;
  label: string;
}

export interface ChartPoint {
  month: string;
  /** null = pending (month started, no data); undefined = not started */
  values: Record<string, number | null> | null;
  started: boolean;
}

const W = 720;
const H = 260;
const PAD = { top: 22, right: 12, bottom: 34, left: 58 };

/** Axis maximum and tick step: 4 or 5 ticks of 1 / 2 / 2.5 / 5 x 10^n, the tightest that fits. */
function niceScale(v: number): { max: number; step: number } {
  if (v <= 0) return { max: 4, step: 1 };
  let best = { max: Infinity, step: 1 };
  for (const count of [4, 5]) {
    const raw = v / count;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 2.5, 5, 10]) {
      const step = m * p;
      if (step * count >= v && step * count < best.max) best = { max: step * count, step };
    }
  }
  return best;
}

export function compact(v: number, money: boolean): string {
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  const pre = money ? "₹" : "";
  const short = (n: number) => String(Number(n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)));
  if (a >= 1e7) return `${sign}${pre}${short(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}${pre}${short(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}${pre}${short(a / 1e3)}K`;
  return `${sign}${pre}${Math.round(a)}`;
}

function full(v: number, money: boolean): string {
  return money ? `₹ ${v.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}` : v.toLocaleString("en-IN");
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="chart-legend">
      {series.map((s, i) => (
        <span key={s.key}>
          <i style={{ background: `var(--series-${i + 1})` }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

function Frame({ scale, money, children, points }: { scale: { max: number; step: number }; money: boolean; children: ReactNode; points: ChartPoint[] }) {
  const ih = H - PAD.top - PAD.bottom;
  const max = scale.max;
  const ticks = Array.from({ length: Math.round(max / scale.step) + 1 }, (_, i) => i * scale.step);
  const band = (W - PAD.left - PAD.right) / points.length;
  return (
    <>
      {ticks.map((t) => {
        const y = PAD.top + ih - (t / max) * ih;
        return (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y} y2={y} className={t === 0 ? "chart-base" : "chart-grid"} />
            <text x={PAD.left - 8} y={y + 4} textAnchor="end" className="chart-tick">
              {compact(t, money)}
            </text>
          </g>
        );
      })}
      {points.map((p, i) => (
        <text key={p.month} x={PAD.left + band * i + band / 2} y={H - PAD.bottom + 18} textAnchor="middle" className="chart-tick">
          {monthLabel(p.month)}
        </text>
      ))}
      {children}
    </>
  );
}

function PendingMark({ x, w }: { x: number; w: number }) {
  const y = H - PAD.bottom;
  return (
    <g className="chart-pending">
      <title>Pending: data not uploaded / entered</title>
      <rect x={x + w / 2 - 10} y={y - 18} width={20} height={18} rx={3} />
      <text x={x + w / 2} y={y - 24} textAnchor="middle">
        Pending
      </text>
    </g>
  );
}

/** Stacked (default) or grouped columns per month. */
export function ColumnChart({
  title,
  series,
  points,
  money = false,
  grouped = false,
  showTotals = true,
}: {
  title: string;
  series: Series[];
  points: ChartPoint[];
  money?: boolean;
  grouped?: boolean;
  showTotals?: boolean;
}) {
  const ih = H - PAD.top - PAD.bottom;
  const values = (p: ChartPoint) => series.map((s) => Math.max(0, p.values?.[s.key] ?? 0));
  const rawMax = Math.max(0, ...points.map((p) => (grouped ? Math.max(0, ...values(p)) : values(p).reduce((a, b) => a + b, 0))));
  const sc = niceScale(rawMax * 1.08);
  const max = sc.max;
  const band = (W - PAD.left - PAD.right) / points.length;
  const scale = (v: number) => (v / max) * ih;
  const base = PAD.top + ih;
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        <Frame scale={sc} money={money} points={points}>
          {points.map((p, i) => {
            const x0 = PAD.left + band * i;
            if (!p.started) return null;
            if (!p.values) return <PendingMark key={p.month} x={x0} w={band} />;
            const vs = values(p);
            const total = vs.reduce((a, b) => a + b, 0);
            if (grouped) {
              const bw = Math.min(16, (band - 12) / series.length - 2);
              const start = x0 + band / 2 - (bw * series.length + 2 * (series.length - 1)) / 2;
              return (
                <g key={p.month}>
                  {series.map((s, si) => {
                    const v = p.values?.[s.key];
                    const h = scale(Math.max(0, v ?? 0));
                    const x = start + si * (bw + 2);
                    return v === null || v === undefined ? null : (
                      <g key={s.key}>
                        <title>{`${monthLabel(p.month, true)} · ${s.label}: ${full(v, money)}`}</title>
                        <path d={topRounded(x, base - h, bw, h)} fill={`var(--series-${si + 1})`} />
                      </g>
                    );
                  })}
                </g>
              );
            }
            const bw = Math.min(24, band - 14);
            const x = x0 + band / 2 - bw / 2;
            let y = base;
            const top = vs.reduce((last, v, si) => (v > 0 ? si : last), -1);
            return (
              <g key={p.month}>
                {series.map((s, si) => {
                  const v = vs[si];
                  if (v <= 0) return null;
                  const h = scale(v);
                  y -= h;
                  const gap = si === top ? 0 : 2;
                  return (
                    <g key={s.key}>
                      <title>{`${monthLabel(p.month, true)} · ${s.label}: ${full(v, money)}`}</title>
                      {si === top ? <path d={topRounded(x, y, bw, h)} fill={`var(--series-${si + 1})`} /> : <rect x={x} y={y + gap} width={bw} height={Math.max(0, h - gap)} fill={`var(--series-${si + 1})`} />}
                      {!money && h >= 15 && (
                        <text x={x + bw / 2} y={y + h / 2 + 4} textAnchor="middle" className={`chart-inlabel ${si === 3 ? "dark" : ""}`}>
                          {v}
                        </text>
                      )}
                    </g>
                  );
                })}
                {showTotals && total > 0 && (
                  <text x={x + bw / 2} y={base - scale(total) - 6} textAnchor="middle" className="chart-value">
                    {compact(total, money)}
                  </text>
                )}
              </g>
            );
          })}
        </Frame>
      </svg>
      <Legend series={series} />
    </figure>
  );
}

function topRounded(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, h, w / 2);
  if (h <= 0) return "";
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/** Lines per month (Revenue vs Net Profit). Gaps where a month is pending. */
export function LineChart({ title, series, points, money = true }: { title: string; series: Series[]; points: ChartPoint[]; money?: boolean }) {
  const ih = H - PAD.top - PAD.bottom;
  const all = points.flatMap((p) => series.map((s) => p.values?.[s.key] ?? 0));
  const sc = niceScale(Math.max(0, ...all) * 1.1);
  const max = sc.max;
  const band = (W - PAD.left - PAD.right) / points.length;
  const xAt = (i: number) => PAD.left + band * i + band / 2;
  const yAt = (v: number) => PAD.top + ih - (Math.max(0, v) / max) * ih;
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        <Frame scale={sc} money={money} points={points}>
          {points.map((p, i) => (p.started && !p.values ? <PendingMark key={p.month} x={PAD.left + band * i} w={band} /> : null))}
          {series.map((s, si) => {
            const segs: string[][] = [[]];
            points.forEach((p, i) => {
              const v = p.values?.[s.key];
              if (v === null || v === undefined) {
                if (segs[segs.length - 1].length) segs.push([]);
                return;
              }
              segs[segs.length - 1].push(`${xAt(i)},${yAt(v)}`);
            });
            let lastIdx = -1;
            points.forEach((p, i) => {
              const v = p.values?.[s.key];
              if (v !== null && v !== undefined) lastIdx = i;
            });
            return (
              <g key={s.key}>
                {segs
                  .filter((sg) => sg.length > 1)
                  .map((sg, k) => (
                    <polyline key={k} points={sg.join(" ")} fill="none" stroke={`var(--series-${si + 1})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  ))}
                {points.map((p, i) => {
                  const v = p.values?.[s.key];
                  if (v === null || v === undefined) return null;
                  return (
                    <g key={p.month}>
                      <title>{`${monthLabel(p.month, true)} · ${s.label}: ${full(v, money)}`}</title>
                      <circle cx={xAt(i)} cy={yAt(v)} r={4} fill={`var(--series-${si + 1})`} className="chart-dot" />
                      <circle cx={xAt(i)} cy={yAt(v)} r={11} fill="transparent" />
                    </g>
                  );
                })}
                {lastIdx >= 0 && (
                  <text x={xAt(lastIdx)} y={yAt(points[lastIdx].values![s.key]!) - 10} textAnchor="middle" className="chart-value">
                    {compact(points[lastIdx].values![s.key]!, money)}
                  </text>
                )}
              </g>
            );
          })}
        </Frame>
      </svg>
      <Legend series={series} />
    </figure>
  );
}
