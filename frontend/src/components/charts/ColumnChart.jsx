import { useMemo, useRef, useState } from "react";
import { niceTicks, num } from "../../lib/format";
import { spreadLabels, useElementWidth } from "../../lib/hooks";

// Vertical column chart (single or stacked).  Marks: <= 24px wide, 4px rounded data-end, square at the
// baseline, 2px surface gap between stacked segments, hairline solid grid, threshold lines.
// data: [{ key, label, segments: [{ key, value, color, label }], status?, dim?, note? }]
function topRounded(x, y, w, h, r) {
  if (h <= 0) return "";
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export default function ColumnChart({
  data,
  height = 300,
  yLabel,
  yMax,
  refLines = [],
  onClick,
  tooltip,
  ariaLabel,
  selectedKey,
  unit = "s",
  minBand = 0,
}) {
  const ref = useRef(null);
  const width = useElementWidth(ref, 900);
  const [hover, setHover] = useState(null);

  const n = data.length;
  const rotate = n > 0 && (width - 110) / n < 34;
  const margin = { top: 22, right: 74, bottom: rotate ? 52 : 28, left: 48 };
  const innerW = Math.max(60, Math.max(width, minBand * n + 122) - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;
  const totals = data.map((d) => d.segments.reduce((s, g) => s + Math.max(0, g.value || 0), 0));
  const dataMax = Math.max(0, ...totals, ...refLines.map((r) => r.value));
  const ticks = useMemo(() => niceTicks(yMax || dataMax * 1.06 || 1, 5), [yMax, dataMax]);
  const top = ticks[ticks.length - 1];
  const y = (v) => margin.top + innerH - (v / top) * innerH;
  const band = innerW / Math.max(1, n);
  const barW = Math.max(2, Math.min(24, band * 0.7));
  const svgW = innerW + margin.left + margin.right;
  const labelYs = spreadLabels(refLines.map((r) => y(r.value)));

  const onMove = (e, i) => {
    const rect = ref.current.getBoundingClientRect();
    setHover({ i, x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  return (
    <div className="chart" ref={ref} style={{ overflowX: svgW > width + 4 ? "auto" : "visible" }}>
      <svg width={svgW} height={height} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={margin.left} x2={margin.left + innerW} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} strokeWidth={1} />
            <text x={margin.left - 8} y={y(t) + 4} textAnchor="end" className="axis-text">
              {num(t, t % 1 ? 1 : 0)}
            </text>
          </g>
        ))}
        {yLabel && (
          <text transform={`translate(12 ${margin.top + innerH / 2}) rotate(-90)`} textAnchor="middle" className="axis-title">
            {yLabel}
          </text>
        )}
        {data.map((d, i) => {
          const cx = margin.left + band * (i + 0.5);
          const x0 = cx - barW / 2;
          let acc = 0;
          const segs = d.segments.filter((s) => (s.value || 0) > 0);
          const last = segs.length - 1;
          const isSel = selectedKey && selectedKey === d.key;
          const faded = (hover && hover.i !== i) || d.dim;
          return (
            <g key={d.key} opacity={faded ? 0.55 : 1}>
              {isSel && <rect x={cx - band / 2 + 1} y={margin.top} width={band - 2} height={innerH} fill="var(--accent-soft)" />}
              {segs.map((s, j) => {
                const y0 = acc;
                acc += s.value;
                const yTop = y(acc) + (j === last ? 0 : 1);
                const yBot = y(y0) - (j === 0 ? 0 : 1);
                const h = Math.max(0, yBot - yTop);
                return j === last ? (
                  <path key={s.key} d={topRounded(x0, yTop, barW, h, 4)} fill={s.color} />
                ) : (
                  <rect key={s.key} x={x0} y={yTop} width={barW} height={h} fill={s.color} />
                );
              })}
              {d.status === "over" && (
                <path
                  d={`M${cx},${y(totals[i]) - 15} l5.5,9.5 h-11 Z`}
                  fill="var(--critical)"
                  stroke="var(--surface)"
                  strokeWidth={1.5}
                >
                  <title>Surcharge</title>
                </path>
              )}
              {d.note && (
                <text x={cx} y={y(totals[i]) - (d.status === "over" ? 19 : 5)} textAnchor="middle" className="axis-text" style={{ fontWeight: 650 }}>
                  {d.note}
                </text>
              )}
              <text
                className="axis-text"
                style={{ fontSize: rotate ? 10 : 11 }}
                transform={rotate ? `translate(${cx + 3} ${margin.top + innerH + 8}) rotate(-90)` : undefined}
                x={rotate ? undefined : cx}
                y={rotate ? undefined : margin.top + innerH + 16}
                textAnchor={rotate ? "end" : "middle"}
              >
                {d.label}
              </text>
              <rect
                x={cx - band / 2}
                y={margin.top - 10}
                width={band}
                height={innerH + 10}
                fill="transparent"
                style={{ cursor: onClick ? "pointer" : "default" }}
                onMouseMove={(e) => onMove(e, i)}
                onMouseLeave={() => setHover(null)}
                onClick={onClick ? () => onClick(d) : undefined}
              />
            </g>
          );
        })}
        {refLines.map((r, i) => (
          <g key={r.label} pointerEvents="none">
            <line
              x1={margin.left}
              x2={margin.left + innerW}
              y1={y(r.value)}
              y2={y(r.value)}
              stroke={r.color || "var(--text)"}
              strokeWidth={r.dashed ? 1.25 : 1.5}
              strokeDasharray={r.dashed ? "5 4" : undefined}
              opacity={r.dashed ? 0.65 : 0.85}
            />
            <text x={margin.left + innerW + 6} y={labelYs[i] + 4} className="ref-label">
              {r.label}
            </text>
          </g>
        ))}
      </svg>
      {hover && tooltip && data[hover.i] && (
        <div
          className="chart-tooltip"
          style={{
            left: Math.min(hover.x + 14, Math.max(0, width - 260)),
            top: Math.max(0, hover.y - 20),
          }}
        >
          {tooltip(data[hover.i], unit)}
        </div>
      )}
    </div>
  );
}
