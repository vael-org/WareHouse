import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { compactMoney, money, num } from "../lib/format";

export type SeriesPoint = { bucket: string; revenue: number; cogs: number; profit: number; salesCount: number };

const H = 260;
const M = { top: 12, right: 8, bottom: 28, left: 56 };

/** Column path with 4px rounded top corners only (data-end), square at the baseline. */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return "";
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
}

/**
 * Stacked columns: COGS (bottom) + Profit (top) = Revenue per period.
 * One currency axis. Hover a column for exact figures; table view for a11y.
 */
export function ProfitChart({ data, label }: { data: SeriesPoint[]; label: (bucket: string) => string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  useLayoutEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  const { max, ticks } = useMemo(() => {
    const max = niceMax(Math.max(0, ...data.map((d) => d.cogs + Math.max(d.profit, 0))));
    return { max, ticks: [0, 0.25, 0.5, 0.75, 1].map((t) => t * max) };
  }, [data]);

  const innerW = Math.max(0, width - M.left - M.right);
  const innerH = H - M.top - M.bottom;
  const band = data.length ? innerW / data.length : 0;
  const barW = Math.max(2, Math.min(36, band * 0.7));
  const y = (v: number) => M.top + innerH - (v / max) * innerH;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(innerW / 64))));
  const h = hover != null ? data[hover] : null;

  return (
    <div className="viz-root">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4 text-xs text-slate-600" aria-hidden={asTable}>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: "var(--series-1)" }} /> Net profit</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: "var(--series-2)" }} /> Cost of goods sold</span>
          <span className="text-slate-400">Column height = revenue</span>
        </div>
        <button className="text-xs font-medium text-indigo-600 hover:underline" onClick={() => setAsTable((v) => !v)}>
          {asTable ? "Show chart" : "Show table"}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
              <tr><th className="px-3 py-2">Period</th><th className="px-3 py-2 text-right">Sales</th><th className="px-3 py-2 text-right">Revenue</th><th className="px-3 py-2 text-right">COGS</th><th className="px-3 py-2 text-right">Profit</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {data.map((d) => (
                <tr key={d.bucket}><td className="px-3 py-1.5">{label(d.bucket)}</td><td className="px-3 py-1.5 text-right">{num(d.salesCount)}</td><td className="px-3 py-1.5 text-right">{money(d.revenue)}</td><td className="px-3 py-1.5 text-right">{money(d.cogs)}</td><td className="px-3 py-1.5 text-right">{money(d.profit)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="relative" onMouseLeave={() => setHover(null)}>
          {data.length === 0 ? (
            <div className="flex h-[260px] items-center justify-center text-sm text-slate-400">No sales in this period</div>
          ) : (
            <svg width={width} height={H} role="img" aria-label="Revenue split into cost of goods sold and net profit per period">
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeDasharray={t === 0 ? undefined : "2 3"} />
                  <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[11px] tabular-nums">{compactMoney(t)}</text>
                </g>
              ))}
              {data.map((d, i) => {
                const x = M.left + i * band + (band - barW) / 2;
                const profit = Math.max(0, d.profit);
                const cogsTop = y(d.cogs);
                const gap = profit > 0 && d.cogs > 0 ? 2 : 0;
                const profitH = Math.max(0, y(0) - y(profit) - gap);
                const dim = hover != null && hover !== i;
                return (
                  <g key={d.bucket} opacity={dim ? 0.45 : 1}>
                    <path d={profit > 0 ? `M${x},${y(0)}h${barW}V${cogsTop}h${-barW}Z` : topRounded(x, cogsTop, barW, y(0) - cogsTop, 4)} fill="var(--series-2)" />
                    {profit > 0 && <path d={topRounded(x, cogsTop - gap - profitH, barW, profitH, 4)} fill="var(--series-1)" />}
                    {i % labelEvery === 0 && (
                      <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="fill-slate-500 text-[11px]">{label(d.bucket)}</text>
                    )}
                    {/* hit target: the full band, taller than the mark */}
                    <rect x={M.left + i * band} y={M.top} width={band} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
                  </g>
                );
              })}
            </svg>
          )}
          {h && hover != null && (
            <div
              className="pointer-events-none absolute z-10 w-48 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg"
              style={{
                left: Math.min(Math.max(0, M.left + hover * band + band / 2 - 96), width - 192),
                top: 0,
              }}
            >
              <div className="mb-1.5 font-semibold text-slate-900">{label(h.bucket)}</div>
              <div className="flex justify-between text-slate-700"><span>Revenue</span><span className="tabular-nums font-medium">{money(h.revenue)}</span></div>
              <div className="flex justify-between text-slate-700"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: "var(--series-2)" }} />COGS</span><span className="tabular-nums">{money(h.cogs)}</span></div>
              <div className="flex justify-between text-slate-700"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: "var(--series-1)" }} />Profit</span><span className="tabular-nums">{money(h.profit)}</span></div>
              <div className="mt-1 flex justify-between text-slate-500"><span>Sales</span><span className="tabular-nums">{num(h.salesCount)}</span></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
