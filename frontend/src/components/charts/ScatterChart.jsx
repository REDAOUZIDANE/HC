import { useMemo, useRef, useState } from "react";
import { niceTicks, num } from "../../lib/format";
import { spreadLabels, useElementWidth } from "../../lib/hooks";

// Scatter / trade-off chart.  Markers >= 8px with a 2px surface ring, short direct labels,
// horizontal threshold lines, per-point hover tooltip and click.
// data: [{ key, x, y, label, color, ring? }]
export default function ScatterChart({
  data,
  height = 300,
  xLabel,
  yLabel,
  xFormat = (v) => num(v, 0),
  yFormat = (v) => num(v, 1),
  refLines = [],
  tooltip,
  onClick,
  ariaLabel,
  xPad = 1,
  selectedKey,
}) {
  const ref = useRef(null);
  const width = useElementWidth(ref, 700);
  const [hover, setHover] = useState(null);
  const margin = { top: 18, right: 78, bottom: 42, left: 54 };
  const innerW = Math.max(60, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const xs = data.map((d) => d.x);
  const ys = data.map((d) => d.y).concat(refLines.map((r) => r.value));
  const xLo = Math.floor(Math.min(...xs) - xPad);
  const xHi = Math.ceil(Math.max(...xs) + xPad);
  const yMinRaw = Math.min(...ys);
  const yMaxRaw = Math.max(...ys);
  const yTicks = useMemo(() => {
    const span = Math.max(1, yMaxRaw - yMinRaw);
    const t = niceTicks(span, 5);
    const step = t[1] - t[0] || 1;
    const lo = Math.floor((yMinRaw - span * 0.08) / step) * step;
    const hi = Math.ceil((yMaxRaw + span * 0.08) / step) * step;
    const out = [];
    for (let v = lo; v <= hi + step * 1e-6; v += step) out.push(+v.toFixed(6));
    return out.length > 1 ? out : [lo, lo + step];
  }, [yMinRaw, yMaxRaw]);
  const yLo = yTicks[0];
  const yHi = yTicks[yTicks.length - 1];
  const x = (v) => margin.left + ((v - xLo) / (xHi - xLo || 1)) * innerW;
  const y = (v) => margin.top + innerH - ((v - yLo) / (yHi - yLo || 1)) * innerH;
  const xTicks = [];
  const xStep = Math.max(1, Math.ceil((xHi - xLo) / 10));
  for (let v = xLo; v <= xHi; v += xStep) xTicks.push(v);

  const labelYs = spreadLabels(refLines.map((r) => y(r.value)));
  // label de-collision: points closer than ~13 px on the same column share one label ("S1 · S2 · S3"),
  // stacked label rows never overlap
  const clusters = [];
  [...data]
    .map((d, i) => ({ d, i, px: x(d.x), py: y(d.y) }))
    .sort((a, b) => a.px - b.px || a.py - b.py)
    .forEach((p) => {
      const c = clusters.find((cl) => Math.abs(cl.px - p.px) < 6 && Math.abs(cl.last - p.py) < 13);
      if (c) {
        c.items.push(p);
        c.last = p.py;
      } else clusters.push({ px: p.px, first: p.py, last: p.py, items: [p] });
    });
  const labelOf = {};
  clusters.forEach((c) => {
    const names = c.items.map((p) => p.d.label).filter(Boolean);
    if (!names.length) return;
    const text = names.length > 4 ? `${names.slice(0, 3).join(" · ")} +${names.length - 3}` : names.join(" · ");
    labelOf[c.items[0].i] = { text, y: (c.first + c.last) / 2 };
  });
  const placed = data.map((d, i) => ({ ...d, lab: labelOf[i] }));

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel}>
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
        {refLines.map((r, ri) => (
          <g key={r.label} pointerEvents="none">
            <line
              x1={margin.left}
              x2={margin.left + innerW}
              y1={y(r.value)}
              y2={y(r.value)}
              stroke={r.color || "var(--text)"}
              strokeDasharray={r.dashed ? "5 4" : undefined}
              strokeWidth={1.5}
              opacity={0.8}
            />
            <text x={margin.left + innerW + 6} y={labelYs[ri] + 4} className="ref-label">
              {r.label}
            </text>
          </g>
        ))}
        {placed.map((d, i) => {
          const sel = selectedKey === d.key || (hover && hover.i === i);
          return (
            <g
              key={d.key}
              style={{ cursor: onClick ? "pointer" : "default" }}
              onMouseEnter={(e) => {
                const rect = ref.current.getBoundingClientRect();
                setHover({ i, px: e.clientX - rect.left, py: e.clientY - rect.top });
              }}
              onMouseLeave={() => setHover(null)}
              onClick={onClick ? () => onClick(d) : undefined}
            >
              <circle cx={x(d.x)} cy={y(d.y)} r={14} fill="transparent" />
              <circle cx={x(d.x)} cy={y(d.y)} r={sel ? 7 : 5.5} fill={d.color || "var(--s1)"} stroke="var(--surface)" strokeWidth={2} />
              {d.ring && <circle cx={x(d.x)} cy={y(d.y)} r={10} fill="none" stroke={d.ring} strokeWidth={1.5} />}
              {d.lab && (
                <text x={x(d.x) + 12} y={d.lab.y + 4} className="axis-text" style={{ fontWeight: 650, fill: "var(--text)" }}>
                  {d.lab.text}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover && tooltip && data[hover.i] && (
        <div className="chart-tooltip" style={{ left: Math.min(hover.px + 14, Math.max(0, width - 280)), top: Math.max(0, hover.py - 24) }}>
          {tooltip(data[hover.i])}
        </div>
      )}
    </div>
  );
}
