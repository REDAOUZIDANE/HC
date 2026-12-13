import { ArrowRight } from "lucide-react";
import { Fragment, useMemo } from "react";
import { num, pct, signed } from "../lib/format";
import { SIDES, SIDE_ORDER } from "../lib/palette";
import { Meter, StatusIcon } from "./ui";

// Plan of the line (pitches × sides), modelled on the "LAYOUT HC" slides:
// the conveyor flows left to right, each column is a pitch, each row a side of the vehicle.
export default function LayoutGrid({ cells, onSelect, selectedId, metric = "saturation", showDelta = false, compact = false }) {
  const { pitches, sides, byKey, zoneOf } = useMemo(() => {
    const ps = [...new Set(cells.map((c) => c.pitch))].sort((a, b) => a - b);
    const all = [];
    if (ps.length) for (let p = ps[0]; p <= ps[ps.length - 1]; p++) all.push(p);
    const sd = SIDE_ORDER.filter((s) => cells.some((c) => c.side === s));
    const map = {};
    const zones = {};
    cells.forEach((c) => {
      (map[`${c.pitch}-${c.side}`] ||= []).push(c);
      zones[c.pitch] = c.zone;
    });
    return { pitches: all, sides: sd, byKey: map, zoneOf: zones };
  }, [cells]);

  // zone header spans
  const zoneSpans = [];
  pitches.forEach((p) => {
    const z = zoneOf[p] || "";
    const last = zoneSpans[zoneSpans.length - 1];
    if (last && last.zone === z) last.span += 1;
    else zoneSpans.push({ zone: z, span: 1 });
  });

  const colW = compact ? 84 : 104;
  return (
    <div>
      <div className="layout-flow">
        Sens de défilement du convoyeur <ArrowRight size={16} /> pas {pitches[0]} → {pitches[pitches.length - 1]}
      </div>
      <div className="layout-grid" style={{ gridTemplateColumns: `104px repeat(${pitches.length}, minmax(${colW}px, 1fr))` }}>
        <div />
        {zoneSpans.map((z, i) => (
          <div key={`z${i}`} className="lg-head" style={{ gridColumn: `span ${z.span}`, borderBottomColor: `var(--s${(i % 8) + 1})` }}>
            Zone {z.zone}
          </div>
        ))}
        <div />
        {pitches.map((p) => (
          <div key={`p${p}`} className="muted tiny" style={{ textAlign: "center" }}>
            Pas {p}
          </div>
        ))}
        {sides.map((side) => (
          <Fragment key={side}>
            <div className="lg-side">
              {SIDES[side] || side} <span className="mono" style={{ marginLeft: 4 }}>({side})</span>
            </div>
            {pitches.map((p) => {
              const list = byKey[`${p}-${side}`];
              if (!list) return <div key={`${side}-${p}`} className="lg-cell" />;
              return (
                <div key={`${side}-${p}`} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {list.map((c) => (
                    <StationCell key={c.id} c={c} onSelect={onSelect} selected={selectedId === c.id} metric={metric} showDelta={showDelta} />
                  ))}
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function StationCell({ c, onSelect, selected, metric, showDelta }) {
  const off = !c.in_perimeter || c.k === 0;
  const k = c.k > 0 ? c.k : 1;
  const crit = (c.criticite || "").split(/[+,/ ]+/).filter(Boolean);
  return (
    <div
      className={`lg-station ${off ? "off" : ""} ${selected ? "selected" : ""}`}
      onClick={onSelect ? () => onSelect(c) : undefined}
      title={`${c.short} — ${c.label}`}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onSelect && onSelect(c)}
    >
      <div className="code">
        <span>{c.short}</span>
        <StatusIcon status={c.status} size={13} />
      </div>
      <div className="tiny muted" style={{ lineHeight: 1.2, height: 26, overflow: "hidden" }}>
        {c.label}
      </div>
      {off ? (
        <div className="tiny muted">{c.status === "closed" ? "Poste fermé" : "Hors effectif"}</div>
      ) : (
        <>
          <div className="val">
            {metric === "peak" ? `${num(c.peak / k, 1)} s pic` : `${num(c.ttm / k, 1)} s`}
            {c.k > 1 && <b style={{ marginLeft: 4 }}>×{c.k}</b>}
            {showDelta && Math.abs(c.delta || 0) > 0.05 && (
              <span className="tiny" style={{ marginLeft: 4, color: c.delta > 0 ? "var(--critical-text)" : "var(--success-text)" }}>
                {signed(c.delta, 1)}
              </span>
            )}
          </div>
          <div className="meter-row" title={`Saturation ${pct(c.saturation)}`}>
            <Meter value={c.saturation} status={c.status} />
          </div>
        </>
      )}
      {crit.length > 0 && (
        <div className="row" style={{ gap: 3 }}>
          {crit.map((t) => (
            <span key={t} className="badge outline" style={{ height: 17, fontSize: 10, padding: "0 5px" }}>
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
