import { Activity, AlertOctagon, Boxes, Gauge, SlidersHorizontal, Timer, Users, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ChartCard from "../components/charts/ChartCard";
import ColumnChart from "../components/charts/ColumnChart";
import Yamazumi, { yamazumiLegend, yamazumiTable } from "../components/charts/Yamazumi";
import DataTable from "../components/DataTable";
import { Card, ErrorBox, Loading, Meter, PageHeader, Segmented, StatTile, StatusBadge } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { num, pct } from "../lib/format";
import { useFetch } from "../lib/hooks";

export default function Dashboard() {
  const { line, version } = useApp();
  const nav = useNavigate();
  const [mode, setMode] = useState("ttm");
  const { data, error, loading } = useFetch(() => Promise.all([api.lines(), api.line(line), api.scenarios(line)]), [line, version]);

  const critical = useMemo(() => {
    if (!data) return [];
    return [...data[1].stations]
      .filter((s) => s.in_perimeter && s.k > 0)
      .sort((a, b) => (b.saturation ?? 0) - (a.saturation ?? 0))
      .slice(0, 9);
  }, [data]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const [lines, detail, scenarios] = data;
  const k = detail.kpis;
  const other = lines.filter((l) => l.code !== line);

  const zoneData = detail.zones.map((z) => ({
    key: z.zone,
    label: `Zone ${z.zone}`,
    segments: [{ key: "load", value: z.mean_load, color: "var(--s1)", label: "Charge moyenne / opérateur" }],
    raw: z,
  }));

  // compare situations at the nominal cycle time; lexicographic tie-breaks
  const nominal = scenarios.filter((s) => s.summary && Math.abs((s.summary.tdef ?? detail.tdef) - detail.tdef) < 1e-6);
  const rank = (list, keys) =>
    [...list].sort((a, b) => {
      for (const [key, dir] of keys) {
        const d = (a.summary[key] ?? 0) - (b.summary[key] ?? 0);
        if (Math.abs(d) > 1e-9) return dir === "min" ? d : -d;
      }
      return 0;
    })[0];
  const feasible = nominal.filter((s) => s.summary.overloaded === 0);
  const highlights = [
    {
      title: "Moins de surcharges (Tdef actuel)",
      sc: rank(nominal, [["overload_total", "min"], ["operators", "min"], ["moves", "min"]]),
      val: (s) => `${num(s.summary.overload_total, 1)} s · ${s.summary.overloaded} poste(s)`,
    },
    { title: "Meilleur rendement (Tdef actuel)", sc: rank(nominal, [["efficiency", "max"], ["overload_total", "min"]]), val: (s) => pct(s.summary.efficiency) },
    feasible.length
      ? { title: "Effectif minimal sans surcharge", sc: rank(feasible, [["operators", "min"], ["moves", "min"]]), val: (s) => `${s.summary.operators} opérateurs` }
      : { title: "Effectif minimal (surcharges résiduelles)", sc: rank(nominal, [["operators", "min"], ["overload_total", "min"]]), val: (s) => `${s.summary.operators} opérateurs` },
    { title: "Cadence maximale atteignable", sc: rank(scenarios.filter((s) => s.summary), [["jph_max", "max"], ["operators", "min"]]), val: (s) => `${num(s.summary.jph_max, 1)} véh/h` },
  ].filter((h) => h.sc);

  return (
    <div style={{ opacity: loading ? 0.6 : 1, transition: "opacity .2s" }}>
      <PageHeader
        title={`Tableau de bord — ${detail.name || line}`}
        sub={`${detail.stations.length} postes analysés (EQUINOX), ${k.stations_active} postes tenus, ${detail.groups.map((g) => g.label).join(" et ")} — volume ${num(detail.volume_total, 0)} véhicules.`}
        actions={
          <>
            <Link className="btn" to="/equilibrage">
              <SlidersHorizontal size={15} /> Optimiser la ligne
            </Link>
            <Link className="btn primary" to="/simulation-3d">
              <Boxes size={15} /> Simulation 3D
            </Link>
          </>
        }
      />

      <div className="grid grid-6">
        <StatTile icon={Users} label="Opérateurs" value={k.operators} foot={<span>minimum théorique {k.n_min}</span>} />
        <StatTile icon={Gauge} label="Rendement d'équilibrage" value={pct(k.efficiency)} foot={<span>perte {pct(k.balance_delay)}</span>} />
        <StatTile icon={Timer} label="Charge max / opérateur" value={num(k.max_load, 1)} unit="s" foot={<span>saturation {pct(k.max_saturation)}</span>} />
        <StatTile icon={AlertOctagon} label="Postes en surcharge" value={k.overloaded} foot={<span>Σ dépassement {num(k.overload_total, 1)} s</span>} />
        <StatTile icon={Zap} label="Postes avec pic VT élevé" value={k.peak_overloaded} foot={<span>Σ dépassements VT {num(k.expected_overrun, 1)} s/véh.</span>} />
        <StatTile icon={Activity} label="Cadence nominale" value={num(k.jph_nominal, 0)} unit="véh/h" foot={<span>max théorique {num(k.jph_max, 1)} véh/h</span>} />
      </div>

      <div className="mt-16">
        <ChartCard
          title="Yamazumi — charge par opérateur et par poste"
          sub="Cliquez sur un poste pour ouvrir son analyse détaillée. La charge est la moyenne pondérée par les volumes (TTM, définition EQUINOX)."
          legend={yamazumiLegend(detail.groups, mode)}
          table={yamazumiTable(detail.stations.filter((s) => s.in_perimeter))}
          actions={
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "ttm", label: "TTM par famille" },
                { value: "peak", label: "Pic VT" },
              ]}
            />
          }
        >
          <Yamazumi
            stations={detail.stations}
            groups={detail.groups}
            tdef={detail.tdef}
            capPeak={detail.tdef * 1.15}
            mode={mode}
            volumeTotal={detail.volume_total}
            onSelect={(s) => nav(`/postes/${s.id}`)}
          />
        </ChartCard>
      </div>

      <div className="grid grid-2 mt-16">
        <Card title="Postes les plus chargés" sub="Classés par saturation (TTM / Tdef)">
          <DataTable
            rows={critical}
            onRowClick={(r) => nav(`/postes/${r.id}`)}
            columns={[
              { key: "short", label: "Poste", render: (r) => <b className="mono">{r.short}</b> },
              { key: "label", label: "Libellé", render: (r) => <span className="small">{r.label}</span> },
              { key: "ttm", label: "TTM", num: true, render: (r) => `${num(r.ttm, 1)} s` },
              { key: "peak", label: "Pic VT", num: true, render: (r) => `${num(r.peak, 0)} s` },
              {
                key: "saturation",
                label: "Saturation",
                render: (r) => (
                  <div className="meter-row">
                    <Meter value={r.saturation} status={r.status} />
                    <span className="num small">{pct(r.saturation, 0)}</span>
                  </div>
                ),
              },
              { key: "status", label: "État", render: (r) => <StatusBadge status={r.status} compact /> },
            ]}
          />
        </Card>
        <ChartCard
          title="Synthèse par zone (tronçons A à F)"
          sub="Charge moyenne par opérateur des postes tenus de chaque zone"
          table={{
            columns: [
              { key: "zone", label: "Zone" },
              { key: "stations", label: "Postes", num: true },
              { key: "operators", label: "Opérateurs", num: true },
              { key: "ttm", label: "Σ TTM (s)", num: true, render: (r) => num(r.ttm, 1) },
              { key: "mean_load", label: "Charge moy. (s)", num: true, render: (r) => num(r.mean_load, 1) },
              { key: "over", label: "Surcharges", num: true },
            ],
            rows: detail.zones,
          }}
        >
          <ColumnChart
            data={zoneData}
            height={262}
            yLabel="Charge moyenne (s)"
            refLines={[{ value: detail.tdef, label: `Tdef ${detail.tdef} s`, color: "var(--critical)" }]}
            tooltip={(d) => (
              <div>
                <div className="tt-title">{d.label}</div>
                <div className="tt-row">
                  <span>Charge moyenne</span>
                  <b>{num(d.raw.mean_load, 1)} s</b>
                </div>
                <div className="tt-row">
                  <span>Postes / opérateurs</span>
                  <b>
                    {d.raw.stations} / {d.raw.operators}
                  </b>
                </div>
                <div className="tt-row">
                  <span>Postes en surcharge</span>
                  <b>{d.raw.over}</b>
                </div>
              </div>
            )}
          />
        </ChartCard>
      </div>

      <div className="grid grid-2 mt-16">
        <Card title="Comparaison des lignes" sub="État actuel recalculé à partir des exports EQUINOX">
          <table className="table">
            <thead>
              <tr>
                <th>Indicateur</th>
                {[detail, ...other].map((l) => (
                  <th key={l.code} className="num">
                    {l.code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ["Postes tenus", (x) => x.kpis.stations_active],
                ["Opérateurs", (x) => x.kpis.operators],
                ["Contenu de travail Σ TTM", (x) => `${num(x.kpis.work_content, 0)} s`],
                ["Rendement d'équilibrage", (x) => pct(x.kpis.efficiency)],
                ["Charge max / opérateur", (x) => `${num(x.kpis.max_load, 1)} s`],
                ["Postes en surcharge", (x) => x.kpis.overloaded],
                ["Indice de lissage", (x) => num(x.kpis.smoothness_index, 1)],
                ["Effectif théorique minimal", (x) => x.kpis.n_min],
                ["Charge hors effectif (PQG/MCV)", (x) => `${num(x.kpis.work_off_perimeter, 0)} s`],
              ].map(([label, f]) => (
                <tr key={label}>
                  <td>{label}</td>
                  {[detail, ...other].map((l) => (
                    <td key={l.code} className="num">
                      {f(l)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card
          title="Meilleures situations calculées"
          sub="Issues du catalogue de scénarios (page Situations possibles)"
          actions={
            <Link className="btn sm" to="/scenarios">
              Tout voir
            </Link>
          }
        >
          {highlights.length === 0 ? (
            <div className="muted">Aucun scénario. Générez le catalogue depuis la page « Situations possibles ».</div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {highlights.map((h) => (
                <Link key={h.title} to={`/scenarios/${h.sc.id}`} className="card" style={{ padding: "10px 12px", display: "block", textDecoration: "none", color: "inherit" }}>
                  <div className="row between">
                    <span className="muted small">{h.title}</span>
                    <b className="small">{h.val(h.sc)}</b>
                  </div>
                  <div style={{ fontWeight: 600, marginTop: 2 }}>
                    <span className="badge info" style={{ marginRight: 6 }}>
                      {h.sc.code}
                    </span>
                    {h.sc.name}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
