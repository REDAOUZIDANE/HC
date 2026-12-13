import { useMemo } from "react";
import { num, pct, signed } from "../../lib/format";
import { groupColor, STATUS } from "../../lib/palette";
import { StatusBadge } from "../ui";
import ColumnChart from "./ColumnChart";

// Yamazumi: per-operator workload of every station, stacked by product group.
// mode 'ttm'  : contribution of each group to the TTM (mixed average, EQUINOX definition)
// mode 'peak' : heaviest vehicle type (VT) of the station
export function yamazumiData(stations, groups, { mode = "ttm", includeOff = false, volumeTotal } = {}) {
  const V = volumeTotal || groups.reduce((s, g) => s + (g.volume || 0), 0) || 1;
  return stations
    .filter((s) => includeOff || (s.in_perimeter && s.k > 0))
    .map((s) => {
      const k = s.k > 0 ? s.k : 1;
      let segments;
      if (mode === "peak") {
        segments = [{ key: "peak", value: s.peak / k, color: "var(--s1)", label: "Pic VT" }];
      } else {
        segments = groups.map((g) => ({
          key: g.code,
          label: g.label || g.code,
          color: groupColor(g.code, groups),
          value: ((s.groups?.[g.code] || 0) * (g.volume || 0)) / V / k,
        }));
      }
      return {
        key: String(s.id),
        label: s.short,
        segments,
        status: s.status,
        dim: !s.in_perimeter || s.k === 0,
        note: s.k > 1 ? `×${s.k}` : undefined,
        raw: s,
      };
    });
}

export default function Yamazumi({ stations, groups, tdef, capPeak, mode = "ttm", onSelect, selectedId, height = 320, yMax, includeOff, volumeTotal }) {
  const data = useMemo(
    () => yamazumiData(stations, groups, { mode, includeOff, volumeTotal }),
    [stations, groups, mode, includeOff, volumeTotal],
  );
  const refLines = [{ value: tdef, label: `Tdef ${num(tdef, 0)} s`, color: "var(--critical)" }];
  if (mode === "ttm") refLines.push({ value: tdef * 0.95, label: "95 %", dashed: true, color: "var(--text-2)" });
  if (mode === "peak" && capPeak) refLines.push({ value: capPeak, label: `+${num((capPeak / tdef - 1) * 100, 0)} %`, dashed: true, color: "var(--text-2)" });

  const tooltip = (d) => {
    const s = d.raw;
    const k = s.k > 0 ? s.k : 1;
    return (
      <div>
        <div className="tt-title">
          {s.short} · <span className="muted">{s.label}</span>
        </div>
        <div style={{ marginBottom: 6 }}>
          <StatusBadge status={s.status} />
        </div>
        {mode === "ttm" &&
          d.segments.map((g) => (
            <div className="tt-row" key={g.key}>
              <span>
                <i className="swatch" style={{ background: g.color }} />
                {g.label}
              </span>
              <b className="num">{num(g.value, 1)} s</b>
            </div>
          ))}
        <div className="tt-row">
          <span>TTM / opérateur</span>
          <b className="num">{num(s.ttm / k, 1)} s</b>
        </div>
        <div className="tt-row">
          <span>Pic VT / opérateur</span>
          <b className="num">{num(s.peak / k, 1)} s</b>
        </div>
        <div className="tt-row">
          <span>Saturation</span>
          <b className="num">{s.saturation === null ? "—" : pct(s.saturation)}</b>
        </div>
        {s.k !== 1 && (
          <div className="tt-row">
            <span>Opérateurs</span>
            <b className="num">{s.k}</b>
          </div>
        )}
        {Math.abs(s.delta || 0) > 0.005 && (
          <div className="tt-row">
            <span>Écart / état actuel</span>
            <b className="num">{signed(s.delta, 1, " s")}</b>
          </div>
        )}
        {(s.units_in > 0 || s.units_out > 0) && (
          <div className="tt-row">
            <span>Unités reçues / cédées</span>
            <b className="num">
              {s.units_in} / {s.units_out}
            </b>
          </div>
        )}
      </div>
    );
  };

  return (
    <ColumnChart
      data={data}
      height={height}
      yLabel={mode === "peak" ? "Pic VT par opérateur (s)" : "Charge par opérateur (s)"}
      refLines={refLines}
      onClick={onSelect ? (d) => onSelect(d.raw) : undefined}
      tooltip={tooltip}
      selectedKey={selectedId ? String(selectedId) : undefined}
      yMax={yMax}
      ariaLabel="Diagramme Yamazumi des charges par poste"
    />
  );
}

export function yamazumiLegend(groups, mode = "ttm") {
  const items =
    mode === "ttm"
      ? groups.map((g) => ({ label: g.label || g.code, color: groupColor(g.code, groups) }))
      : [{ label: "Pic VT (véhicule le plus chargé)", color: "var(--s1)" }];
  items.push({ label: "Tdef", type: "line", color: "var(--critical)" });
  items.push({
    label: STATUS.over.label,
    type: "icon",
    icon: (
      <svg width="12" height="11" aria-hidden="true">
        <path d="M6,0 l6,10.4 h-12 Z" fill="var(--critical)" />
      </svg>
    ),
  });
  return items;
}

export function yamazumiTable(stations) {
  return {
    columns: [
      { key: "short", label: "Poste" },
      { key: "k", label: "Opérateurs", num: true },
      { key: "ttm", label: "TTM (s)", num: true, render: (r) => num(r.ttm, 1) },
      { key: "peak", label: "Pic VT (s)", num: true, render: (r) => num(r.peak, 1) },
      { key: "saturation", label: "Saturation", num: true, render: (r) => (r.saturation === null ? "—" : pct(r.saturation)) },
      { key: "status", label: "État", render: (r) => <StatusBadge status={r.status} /> },
    ],
    rows: stations,
  };
}
