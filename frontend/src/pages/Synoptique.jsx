import { GitBranch } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Legend } from "../components/charts/ChartCard";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, KindBadge, Loading, PageHeader, Segmented, SrBadge } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { niceTicks, num, pct } from "../lib/format";
import { useElementWidth, useFetch } from "../lib/hooks";
import { groupColor } from "../lib/palette";

export default function Synoptique() {
  const { line, version } = useApp();
  const nav = useNavigate();
  const [focus, setFocus] = useState("all");
  const [side, setSide] = useState("");
  const [station, setStation] = useState("");
  const [kind, setKind] = useState("");
  const { data, error } = useFetch(() => api.synoptique(line), [line, version]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const groups = data.groups;
  const unitCount = (l) => Object.values(l.groups).reduce((a, g) => a + g.length, 0);
  const lanes = data.lanes.filter((l) => l.stations.length && unitCount(l) > 0);
  const idle = data.lanes.filter((l) => l.stations.length && unitCount(l) === 0);
  const gamme = data.gamme.filter(
    (o) => (!side || o.side === side) && (!station || o.station === station) && (!kind || o.kind === kind),
  );
  const stationsOfSide = [...new Set(data.gamme.filter((o) => !side || o.side === side).map((o) => o.station))];
  const nUnits = lanes.reduce((t, l) => t + Object.values(l.groups).reduce((a, g) => a + g.length, 0), 0);
  const nLocked = lanes.reduce((t, l) => t + Object.values(l.groups).reduce((a, g) => a + g.filter((u) => u.lock).length, 0), 0);

  return (
    <div>
      <PageHeader
        title={`Ordre synoptique des gammes — ${line}`}
        sub={`${data.gamme.length} opérations ordonnées par pas, côté et rang EQUINOX · ${nUnits} unités d'affectation (${nLocked} verrouillées) réparties sur ${lanes.length} côtés.`}
      />
      <Callout icon={GitBranch}>
        <b>Règles appliquées par tous les calculs d'équilibrage.</b> (1) Une unité d'affectation regroupe une opération et les opérations
        complémentaires (déplacements, prises) qui la précèdent : elles se déplacent ensemble. (2) Sur un même côté du véhicule et pour un même
        groupe produit, les unités gardent leur ordre de gamme : une opération ne peut jamais être affectée en amont d'une opération qui la précède.
        (3) Les transferts se font entre postes du même côté, dans une fenêtre de ±2 pas par défaut. (4) Les opérations Sécurité (S) et
        Sécurité-Réglementaire (SR) restent à leur poste. (5) Les postes à effectif nul (PQG, MCV, FT) sont hors périmètre.
      </Callout>

      <Card
        className="mt-16"
        title="Contenu des postes dans l'ordre de la gamme"
        sub="Pour chaque côté : les unités sont empilées de bas en haut dans l'ordre synoptique, au-dessus de la charge fixe du poste. Seules les unités en bas ou en haut d'une pile peuvent changer de poste sans rompre l'ordre."
        actions={
          <Segmented
            value={focus}
            onChange={setFocus}
            options={[{ value: "all", label: "Tous les groupes" }, ...groups.map((g) => ({ value: g.code, label: g.code }))]}
          />
        }
      >
        <div className="mb-12">
          <Legend
            items={[
              ...groups.map((g) => ({ label: g.label, color: groupColor(g.code, groups) })),
              { label: "Charge fixe (non déplaçable)", color: "var(--neutral-series)" },
              {
                label: "Unité verrouillée (S/SR ou utilisateur)",
                type: "icon",
                icon: (
                  <svg width="12" height="12" aria-hidden="true">
                    <rect width="12" height="12" rx="2" fill="var(--s1)" />
                    <path d="M-2,4 l6,-6 M-2,10 l12,-12 M4,14 l10,-10" stroke="rgba(0,0,0,0.45)" strokeWidth="2" />
                  </svg>
                ),
              },
              { label: "Tdef", type: "line", color: "var(--critical)" },
            ]}
          />
        </div>
        <div className="stack" style={{ gap: 22 }}>
          {lanes.map((l) => (
            <LaneStack key={l.side} lane={l} groups={groups} tdef={data.tdef} focus={focus} onStation={(id) => nav(`/postes/${id}`)} />
          ))}
        </div>
        {idle.length > 0 && (
          <div className="small muted mt-12">
            Côtés sans opération déplaçable (postes hors effectif uniquement) :{" "}
            {idle.map((l) => `${l.label} (${l.stations.map((s) => s.short).join(", ")})`).join(" · ")}.
          </div>
        )}
      </Card>

      <Card className="mt-16" title="Gamme complète de la ligne" sub="Toutes les opérations, dans l'ordre synoptique (pas → côté → rang)">
        <DataTable
          rows={gamme}
          pageSize={50}
          searchKeys={["code", "label", "station", "condition"]}
          rowClass={(o) => (o.rank === null ? "dim" : "")}
          tools={
            <>
              <select className="select input" value={side} onChange={(e) => { setSide(e.target.value); setStation(""); }}>
                <option value="">Tous les côtés</option>
                {lanes.map((l) => (
                  <option key={l.side} value={l.side}>
                    {l.label}
                  </option>
                ))}
              </select>
              <select className="select input" value={station} onChange={(e) => setStation(e.target.value)}>
                <option value="">Tous les postes</option>
                {stationsOfSide.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select className="select input" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Tous les types</option>
                {["M", "OC", "E", "Q", "A", "D"].map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </>
          }
          columns={[
            { key: "pitch", label: "Pas", num: true },
            { key: "station", label: "Poste", render: (o) => <span className="mono">{o.station}</span> },
            { key: "rank", label: "Rang", num: true, render: (o) => (o.rank === null ? <span className="muted">—</span> : o.rank) },
            { key: "code", label: "Code", render: (o) => <span className="mono">{o.code}</span> },
            { key: "kind", label: "Type", render: (o) => <KindBadge kind={o.kind} subkind={o.subkind} /> },
            { key: "sr", label: "S/R", render: (o) => <SrBadge sr={o.sr} /> },
            { key: "label", label: "Libellé", render: (o) => <span className="small">{o.label}</span> },
            { key: "time", label: "Temps (s)", num: true, render: (o) => num(o.time, 2) },
            { key: "freq", label: "Fréq.", num: true, render: (o) => pct(o.freq, 0) },
            { key: "families", label: "Familles", render: (o) => <span className="tiny">{o.families.join(", ")}</span> },
            {
              key: "movable",
              label: "Déplaçable",
              render: (o) =>
                o.sr === "S" || o.sr === "SR" ? (
                  <span className="badge over">verrou {o.sr}</span>
                ) : o.user_lock ? (
                  <span className="badge over">verrou utilisateur</span>
                ) : o.movable ? (
                  <span className="badge ok">oui</span>
                ) : (
                  <span className="muted tiny">non</span>
                ),
            },
          ]}
        />
      </Card>
    </div>
  );
}

// Stacked view of one side of the line: one column per station, units stacked in synoptic order.
function LaneStack({ lane, groups, tdef, focus, onStation }) {
  const ref = useRef(null);
  const width = useElementWidth(ref, 900);
  const [hover, setHover] = useState(null);

  const cols = useMemo(() => {
    const idx = Object.fromEntries(lane.stations.map((s, i) => [s.id, i]));
    const out = lane.stations.map((s) => ({ s, units: [], fixed: 0 }));
    groups.forEach((g) => {
      (lane.groups[g.code] || []).forEach((u) => {
        const i = idx[u.station_id];
        if (i !== undefined) out[i].units.push({ ...u, group: g.code });
      });
    });
    out.forEach((c) => {
      c.units.sort((a, b) => (a.ops[0]?.rank ?? 0) - (b.ops[0]?.rank ?? 0));
      const eff = Math.max(1, c.s.effectif || 1);
      const moved = c.units.reduce((t, u) => t + u.mix, 0);
      c.fixed = Math.max(0, c.s.ttm - moved) / eff;
      c.eff = eff;
      c.total = c.s.ttm / eff;
    });
    return out;
  }, [lane, groups]);

  const height = 250;
  const margin = { top: 14, right: 70, bottom: 34, left: 48 };
  const innerW = Math.max(100, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;
  const ticks = niceTicks(Math.max(tdef * 1.12, ...cols.map((c) => c.total)), 5);
  const top = ticks[ticks.length - 1];
  const y = (v) => margin.top + innerH - (v / top) * innerH;
  const band = innerW / Math.max(1, cols.length);
  const barW = Math.max(8, Math.min(58, band * 0.62));

  const onMove = (e, payload) => {
    const rect = ref.current.getBoundingClientRect();
    setHover({ ...payload, x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  return (
    <div>
      <div className="row between" style={{ marginBottom: 4 }}>
        <b>
          Côté {lane.label} <span className="muted mono">({lane.side})</span>
        </b>
        <span className="muted small">
          {lane.stations.length} postes · {Object.values(lane.groups).reduce((t, g) => t + g.length, 0)} unités
        </span>
      </div>
      <div className="chart" ref={ref}>
        <svg width={width} height={height} role="img" aria-label={`Contenu des postes côté ${lane.label}`}>
          <defs>
            <pattern id={`hatch-${lane.side}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="transparent" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(0,0,0,0.42)" strokeWidth="2.2" />
            </pattern>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={margin.left} x2={margin.left + innerW} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} />
              <text x={margin.left - 8} y={y(t) + 4} textAnchor="end" className="axis-text">
                {num(t, 0)}
              </text>
            </g>
          ))}
          <text transform={`translate(12 ${margin.top + innerH / 2}) rotate(-90)`} textAnchor="middle" className="axis-title">
            Charge / opérateur (s)
          </text>
          {cols.map((c, i) => {
            const cx = margin.left + band * (i + 0.5);
            const x0 = cx - barW / 2;
            let acc = 0;
            const segs = [];
            const off = c.s.effectif === 0;
            if (c.fixed > 0.01) {
              segs.push(
                <rect
                  key="fixed"
                  x={x0}
                  y={y(c.fixed)}
                  width={barW}
                  height={Math.max(0, y(0) - y(c.fixed))}
                  fill="var(--neutral-series)"
                  opacity={off ? 0.45 : 0.75}
                  onMouseMove={(e) => onMove(e, { kind: "fixed", c })}
                  onMouseLeave={() => setHover(null)}
                />,
              );
              acc = c.fixed;
            }
            c.units.forEach((u) => {
              const h = u.mix / c.eff;
              const y0 = y(acc + h);
              const hh = Math.max(0.5, y(acc) - y(acc + h) - 1);
              const faded = focus !== "all" && focus !== u.group;
              segs.push(
                <g key={u.key} opacity={faded ? 0.22 : 1} onMouseMove={(e) => onMove(e, { kind: "unit", u, c })} onMouseLeave={() => setHover(null)}>
                  <rect x={x0} y={y0} width={barW} height={hh} fill={groupColor(u.group, groups)} />
                  {u.lock && <rect x={x0} y={y0} width={barW} height={hh} fill={`url(#hatch-${lane.side})`} />}
                  {hover && hover.kind === "unit" && hover.u.key === u.key && (
                    <rect x={x0 - 1} y={y0 - 1} width={barW + 2} height={hh + 2} fill="none" stroke="var(--text)" strokeWidth={1.5} />
                  )}
                </g>,
              );
              acc += h;
            });
            return (
              <g key={c.s.id}>
                {segs}
                {c.total > tdef + 1e-6 && (
                  <path d={`M${cx},${y(c.total) - 14} l5.5,9.5 h-11 Z`} fill="var(--critical)" stroke="var(--surface)" strokeWidth={1.5}>
                    <title>Surcharge</title>
                  </path>
                )}
                <text
                  x={cx}
                  y={margin.top + innerH + 15}
                  textAnchor="middle"
                  className="axis-text"
                  style={{ cursor: "pointer", fontWeight: 650, fontFamily: "var(--mono)" }}
                  onClick={() => onStation(c.s.id)}
                >
                  {c.s.short}
                </text>
                <text x={cx} y={margin.top + innerH + 28} textAnchor="middle" className="axis-text" style={{ fontSize: 10 }}>
                  {off ? "hors eff." : `${num(c.total, 1)} s`}
                </text>
              </g>
            );
          })}
          <line x1={margin.left} x2={margin.left + innerW} y1={y(tdef)} y2={y(tdef)} stroke="var(--critical)" strokeWidth={1.5} opacity={0.85} pointerEvents="none" />
          <text x={margin.left + innerW + 6} y={y(tdef) + 4} className="ref-label">
            Tdef {num(tdef, 0)} s
          </text>
        </svg>
        {hover && (
          <div className="chart-tooltip" style={{ left: Math.min(hover.x + 14, Math.max(0, width - 330)), top: Math.max(0, hover.y - 20) }}>
            {hover.kind === "fixed" ? (
              <>
                <div className="tt-title">
                  {hover.c.s.short} · charge fixe
                </div>
                <div className="tt-row">
                  <span>Opérations non déplaçables</span>
                  <b className="num">{num(hover.c.fixed, 2)} s</b>
                </div>
                <div className="tt-row">
                  <span>TTM du poste</span>
                  <b className="num">{num(hover.c.total, 2)} s</b>
                </div>
              </>
            ) : (
              <>
                <div className="tt-title">
                  {hover.u.station} · {hover.u.group} · unité n° {hover.u.order + 1}
                </div>
                {hover.u.ops.map((o) => (
                  <div className="tt-row" key={o.id}>
                    <span className="small" style={{ maxWidth: 230 }}>
                      <span className="mono">{o.code}</span> {o.label}
                    </span>
                    <b className="num">{num(o.time, 1)} s</b>
                  </div>
                ))}
                <div className="tt-row" style={{ marginTop: 4 }}>
                  <span>Contribution au TTM</span>
                  <b className="num">{num(hover.u.mix, 2)} s</b>
                </div>
                <div className="tt-row">
                  <span>Cumul dans la gamme du côté</span>
                  <b className="num">{num(hover.u.cum, 1)} s</b>
                </div>
                <div className="tt-row">
                  <span>Statut</span>
                  <b>{hover.u.lock ? `verrouillée (${hover.u.lock})` : "déplaçable"}</b>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
