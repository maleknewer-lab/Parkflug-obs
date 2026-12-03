"use client";

// Revenue chart in stock-exchange style (admin only), as in docs/ui-html/auswertung.html:
// ranges 1W/1M/3M/6M/1J, line + area with the 7-day average, or candles (daily up to 1M, weekly above,
// on the 7-day average); total of the range and change vs. the previous period (green up / red down),
// last-value marker on the right axis, crosshair tooltip, values as a table for screen readers.
// Styling: .trade-* / .seg / .tip from styles/app.css (tokens --accent / --red / --line / --muted).

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { candles, movingAverage, RANGES, rangeStats, type RangeKey } from "@/lib/reports/revenue";
import { formatMoney, intlLocale } from "@/lib/i18n";

// Drawn in real pixels of the container (not scaled down), so the labels stay readable on a phone.
const L = 6;
const T = 10;


export function RevenueChart(props: { days: string[]; values: number[]; initialRange?: RangeKey; title?: string }) {
  const { days, values } = props;
  const t = useTranslations("revenueChart");
  const locale = useLocale();
  const nf = intlLocale(locale);
  const en = locale === "en";
  const eur = (cents: number) => formatMoney(cents, locale);
  const short = (cents: number) => {
    const v = cents / 100;
    const n = Math.abs(v) >= 1000 ? (v / 1000).toLocaleString(nf, { maximumFractionDigits: 1 }) + "k" : Math.round(v).toLocaleString(nf);
    return en ? `€${n}` : `${n} €`;
  };
  const dm = (key: string) => (en ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : `${key.slice(8, 10)}.${key.slice(5, 7)}.`);
  const dmy = (key: string) => (en ? `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}` : `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}`);
  const [range, setRange] = useState<RangeKey>(props.initialRange ?? "3M");
  const [mode, setMode] = useState<"line" | "candle">("line");
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 600 ? 240 : 300;
  const R = W - 62; // plot right edge; axis labels to the right
  const B = H - 24;
  const AX = R + 8; // x of the axis labels
  const tickCount = W < 600 ? 3 : 6;

  const n = Math.min(RANGES[range], values.length);
  const start = values.length - n;
  const avg = useMemo(() => movingAverage(values), [values]);
  const stats = rangeStats(values, n);
  const up = stats.changeCents >= 0;
  const color = up ? "var(--accent)" : "var(--red)";
  const gradId = "rev-grad";

  const shown = values.slice(start);
  const shownAvg = avg.slice(start);
  const cs = mode === "candle" ? candles(avg, start, n) : [];

  // y-scale: line from 0, candles around their range
  let lo = 0;
  let hi = Math.max(1, ...shown, ...shownAvg);
  if (mode === "candle" && cs.length) {
    lo = Math.min(...cs.map((c) => c.low));
    hi = Math.max(...cs.map((c) => c.high));
    const pad = Math.max(1, (hi - lo) * 0.12);
    lo = Math.max(0, lo - pad);
    hi = hi + pad;
  } else hi *= 1.08;
  const y = (v: number) => B - ((v - lo) / (hi - lo || 1)) * (B - T);
  const x = (i: number) => L + (n <= 1 ? 0 : ((i - start) / (n - 1)) * (R - L));

  const linePath = shown.map((v, k) => `${k ? "L" : "M"}${x(start + k).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const avgPath = shownAvg.map((v, k) => `${k ? "L" : "M"}${x(start + k).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const areaPath = `${linePath}L${x(values.length - 1).toFixed(1)} ${B}L${L} ${B}Z`;
  const grid = [0, 1, 2, 3, 4].map((g) => lo + ((hi - lo) * g) / 4);
  const ticks = Array.from({ length: tickCount + 1 }, (_, t) => start + Math.round(((n - 1) * t) / tickCount));
  const lastV = mode === "candle" && cs.length ? cs[cs.length - 1].close : values[values.length - 1] ?? 0;
  const candleW = cs.length ? Math.max(2, Math.min(14, ((R - L) / cs.length) * 0.6)) : 0;
  // candles sit in equal slots, so the first and last one are never cut at the edges
  const cx = (k: number) => L + ((k + 0.5) / Math.max(1, cs.length)) * (R - L);

  const onMove = (e: React.PointerEvent) => {
    const svg = svgRef.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(start + ((px - L) / (R - L)) * (n - 1));
    setHover(Math.max(start, Math.min(values.length - 1, i)));
  };

  const hc = hover !== null && mode === "candle" ? cs.find((c) => hover >= c.start && hover <= c.end) ?? null : null;
  const tipText =
    hover === null
      ? ""
      : hc
        ? `${dm(days[hc.start])}–${dmy(days[hc.end])} · Ø7 ${eur(Math.round(hc.open))} → ${eur(Math.round(hc.close))}`
        : `${dmy(days[hover])} · ${eur(values[hover])} · Ø7 ${eur(Math.round(avg[hover]))}`;

  return (
    <div className="card pad">
      <div className="trade-h">
        <div>
          <div className="l">{t("header", { title: props.title ?? t("revenue"), range })}</div>
          <div className="v num">{eur(stats.totalCents)}</div>
          <div className={`chg ${up ? "up" : "dn"}`}>
            {up ? "▲" : "▼"} {stats.changePct === null ? t("new") : `${stats.changePct >= 0 ? "+" : ""}${stats.changePct.toLocaleString(nf, { maximumFractionDigits: 1 })} %`}
            {" · "}{stats.changeCents >= 0 ? "+" : "−"}{eur(Math.abs(stats.changeCents))}{" "}
            <span className="muted" style={{ fontWeight: 500 }}>{t("vsPrevious")}</span>
          </div>
        </div>
        <div className="trade-ctl">
          <div className="seg" role="group" aria-label={t("range")}>
            {(Object.keys(RANGES) as RangeKey[]).map((k) => (
              <button key={k} type="button" className={k === range ? "on" : ""} aria-pressed={k === range} onClick={() => setRange(k)}>{k}</button>
            ))}
          </div>
          <div className="seg" role="group" aria-label={t("display")}>
            <button type="button" className={mode === "line" ? "on" : ""} aria-pressed={mode === "line"} onClick={() => setMode("line")}>{t("line")}</button>
            <button type="button" className={mode === "candle" ? "on" : ""} aria-pressed={mode === "candle"} onClick={() => setMode("candle")}>{t("candles")}</button>
          </div>
        </div>
      </div>

      <div className="trade-w" ref={wrapRef}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t("chartLabel", { range })}
          onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {grid.map((g, k) => (
            <g key={k}>
              <line x1={L} x2={R} y1={y(g)} y2={y(g)} style={{ stroke: "var(--line)" }} strokeDasharray={k === 0 ? "" : "2 4"} />
              <text x={AX} y={y(g) + 4} fontSize={11} style={{ fill: "var(--muted)" }}>{short(g)}</text>
            </g>
          ))}
          {ticks.map((t, k) => (
            <text key={k} x={x(t)} y={H - 6} fontSize={11} textAnchor={k === 0 ? "start" : k === tickCount ? "end" : "middle"} style={{ fill: "var(--muted)" }}>{dm(days[t])}</text>
          ))}

          {mode === "line" ? (
            <>
              <defs>
                <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" style={{ stopColor: color, stopOpacity: 0.28 }} />
                  <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
                </linearGradient>
              </defs>
              <path d={areaPath} fill={`url(#${gradId})`} />
              <path d={avgPath} fill="none" strokeWidth={1.2} strokeDasharray="4 3" opacity={0.7} style={{ stroke: "var(--muted)" }} />
              <path d={linePath} fill="none" strokeWidth={2} strokeLinejoin="round" style={{ stroke: color }} />
            </>
          ) : (
            cs.map((c, k) => {
              const mid = cx(k);
              const rising = c.close >= c.open;
              const col = rising ? "var(--accent)" : "var(--red)";
              const top = y(Math.max(c.open, c.close));
              const h = Math.max(1, Math.abs(y(c.open) - y(c.close)));
              return (
                <g key={k}>
                  <line x1={mid} x2={mid} y1={y(c.high)} y2={y(c.low)} strokeWidth={1.2} style={{ stroke: col }} />
                  <rect x={mid - candleW / 2} y={top} width={candleW} height={h} rx={1.5} style={{ fill: col }} />
                </g>
              );
            })
          )}

          {/* last value on the right axis */}
          <line x1={L} x2={R} y1={y(lastV)} y2={y(lastV)} strokeDasharray="3 3" opacity={0.8} style={{ stroke: color }} />
          <rect x={R + 2} y={y(lastV) - 10} width={58} height={20} rx={5} style={{ fill: color }} />
          <text x={AX} y={y(lastV) + 4} fontSize={11} fontWeight={700} style={{ fill: "var(--accent-ink, #0f2419)" }}>{short(lastV)}</text>

          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={B} strokeDasharray="3 3" opacity={0.5} style={{ stroke: "var(--ink)" }} />
              {mode === "line" && (
                <>
                  <line x1={L} x2={R} y1={y(values[hover])} y2={y(values[hover])} strokeDasharray="3 3" opacity={0.35} style={{ stroke: "var(--ink)" }} />
                  <circle cx={x(hover)} cy={y(values[hover])} r={4.5} strokeWidth={2} style={{ fill: color, stroke: "var(--surface)" }} />
                </>
              )}
            </g>
          )}
          <rect x={L} y={T} width={R - L} height={B - T} fill="transparent" />
        </svg>
        <div className={`tip${hover !== null ? " on" : ""}`} style={{ left: hover !== null ? `${(x(hover) / W) * 100}%` : "50%" }}>{tipText}</div>
      </div>

      <div className="trade-f">
        <span>{t("today")} <b>{eur(values[values.length - 1] ?? 0)}</b></span>
        <span>{t("avgPerDay")} <b>{eur(stats.avgPerDayCents)}</b></span>
        <span>{t("bestDay")} <b>{stats.best ? `${dm(days[stats.best.index])} · ${eur(stats.best.cents)}` : "—"}</b></span>
        <span><i style={{ display: "inline-block", width: 14, borderTop: "1.5px dashed var(--muted)", verticalAlign: "middle" }} /> {t("avg7")}</span>
      </div>

      <details className="trade-tbl">
        <summary>{t("asTable")}</summary>
        <table className="tbl">
          <thead><tr><th>{t("colDay")}</th><th className="r">{t("revenue")}</th><th className="r">{t("avg7")}</th></tr></thead>
          <tbody>
            {shown.map((_, k) => {
              const i = values.length - 1 - k;
              return (
                <tr key={days[i]}><td>{dmy(days[i])}</td><td className="r">{eur(values[i])}</td><td className="r">{eur(Math.round(avg[i]))}</td></tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </div>
  );
}
