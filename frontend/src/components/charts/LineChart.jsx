import { useMemo, useRef, useState } from "react";
import { niceTicks, num } from "../../lib/format";
import { spreadLabels, useElementWidth } from "../../lib/hooks";

// Multi-series line chart with crosshair tooltip.  2px lines, >= 8px markers with a 2px surface ring.
// data: [{ [xKey]: number, [series.key]: number }] ; series: [{ key, label, color, dashed? }]
export default function LineChart({
  data,
  series,
  xKey = "x",
  xLabel,
  yLabel,
  xFormat = (v) => num(v, 0),
  yFormat = (v) => num(v, 1),
  height = 260,
  refLines = [],
  yMinZero = true,
  markers = "auto",
  ariaLabel,
  reverseX = false,
}) {
  const ref = useRef(null);
  const width = useElementWidth(ref, 700);
  const [hover, setHover] = useState(null);
  const margin = { top: 16, right: 70, bottom: 40, left: 52 };
  const innerW = Math.max(60, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const xs = data.map((d) => d[xKey]);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const vals = [];
  data.forEach((d) => series.forEach((s) => d[s.key] !== null && d[s.key] !== undefined && vals.push(d[s.key])));
  refLines.forEach((r) => vals.push(r.value));
  const vMax = Math.max(...vals, 0);
  const vMin = yMinZero ? 0 : Math.min(...vals);
  const span = vMax - vMin || 1;
  const yTicks = useMemo(() => {
    if (yMinZero) return niceTicks(vMax * 1.05 || 1, 5);
    const t = niceTicks(span * 1.1, 5);
    const base = Math.floor(vMin / (t[1] || 1)) * (t[1] || 1);
    return t.map((v) => +(v + base).toFixed(6));
  }, [vMax, vMin, span, yMinZero]);
  const yLo = yTicks[0];
  const yHi = yTicks[yTicks.length - 1];
  const x = (v) => {
    const f = xMax === xMin ? 0.5 : (v - xMin) / (xMax - xMin);
    return margin.left + (reverseX ? 1 - f : f) * innerW;
  };
  const y = (v) => margin.top + innerH - ((v - yLo) / (yHi - yLo || 1)) * innerH;
  const xTicks = useMemo(() => {
    const uniq = [...new Set(xs)].sort((a, b) => a - b);
    if (uniq.length <= 12) return uniq;
    const step = Math.ceil(uniq.length / 10);
    return uniq.filter((_, i) => i % step === 0);
  }, [xs]);
  const showMarkers = markers === "all" || (markers === "auto" && data.length <= 24);
  const labelYs = spreadLabels(refLines.map((r) => y(r.value)));

  const onMove = (e) => {
    const rect = ref.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    let best = 0;
    let bd = Infinity;
    data.forEach((d, i) => {
      const dd = Math.abs(x(d[xKey]) - mx);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    setHover({ i: best, px: e.clientX - rect.left, py: e.clientY - rect.top });
  };

  const path = (s) => {
    let dstr = "";
    let pen = false;
    data.forEach((d) => {
      const v = d[s.key];
      if (v === null || v === undefined) {
        pen = false;
        return;
      }
      dstr += `${pen ? "L" : "M"}${x(d[xKey]).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return dstr;
  };

  const hd = hover ? data[hover.i] : null;
  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={margin.left} x2={margin.left + innerW} y1={y(t)} y2={y(t)} stroke={t === yLo ? "var(--axis)" : "var(--grid)"} />
            <text x={margin.left - 8} y={y(t) + 4} textAnchor="end" className="axis-text">
              {yFormat(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={margin.top + innerH + 16} textAnchor="middle" className="axis-text">
            {xFormat(t)}
          </text>
        ))}
        {xLabel && (
          <text x={margin.left + innerW / 2} y={height - 4} textAnchor="middle" className="axis-title">
            {xLabel}
          </text>
        )}
        {yLabel && (
          <text transform={`translate(13 ${margin.top + innerH / 2}) rotate(-90)`} textAnchor="middle" className="axis-title">
            {yLabel}
          </text>
        )}
        {refLines.map((r, i) => (
          <g key={r.label}>
            <line x1={margin.left} x2={margin.left + innerW} y1={y(r.value)} y2={y(r.value)} stroke={r.color || "var(--text)"} strokeDasharray={r.dashed ? "5 4" : undefined} opacity={0.7} strokeWidth={1.25} />
            <text x={margin.left + innerW + 6} y={labelYs[i] + 4} className="ref-label">
              {r.label}
            </text>
          </g>
        ))}
        {series.map((s) => (
          <path key={s.key} d={path(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? "6 4" : undefined} />
        ))}
        {showMarkers &&
          series.map((s) =>
            data.map((d, i) =>
              d[s.key] === null || d[s.key] === undefined ? null : (
                <circle key={`${s.key}-${i}`} cx={x(d[xKey])} cy={y(d[s.key])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              ),
            ),
          )}
        {hd && (
          <g pointerEvents="none">
            <line x1={x(hd[xKey])} x2={x(hd[xKey])} y1={margin.top} y2={margin.top + innerH} stroke="var(--axis)" />
            {series.map((s) =>
              hd[s.key] === null || hd[s.key] === undefined ? null : (
                <circle key={s.key} cx={x(hd[xKey])} cy={y(hd[s.key])} r={5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
              ),
            )}
          </g>
        )}
      </svg>
      {hd && (
        <div className="chart-tooltip" style={{ left: Math.min(hover.px + 14, Math.max(0, width - 230)), top: Math.max(0, hover.py - 30) }}>
          <div className="tt-title">
            {xLabel ? `${xLabel} : ` : ""}
            {xFormat(hd[xKey])}
          </div>
          {series.map((s) => (
            <div className="tt-row" key={s.key}>
              <span>
                <i className="swatch" style={{ background: s.color }} />
                {s.label}
              </span>
              <b className="num">{hd[s.key] === null || hd[s.key] === undefined ? "—" : yFormat(hd[s.key])}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
