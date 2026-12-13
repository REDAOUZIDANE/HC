import { Layers, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ChartCard from "../components/charts/ChartCard";
import ScatterChart from "../components/charts/ScatterChart";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, JobProgress, Loading, PageHeader, StatusIcon } from "../components/ui";
import { api, waitJob } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { date, num, pct } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { satStatus, STATUS } from "../lib/palette";

const ORIGIN = { auto: "Catalogue", user: "Utilisateur", manual: "Ajusté" };

export function kindLabel(meta, kind) {
  if (kind === "manual") return "Ajustement manuel";
  return meta.objectives.find((o) => o.code === kind)?.label || kind || "—";
}

export default function Scenarios() {
  const { meta, line, version } = useApp();
  const nav = useNavigate();
  const [job, setJob] = useState(null);
  const [jobErr, setJobErr] = useState(null);
  const [selected, setSelected] = useState([]);
  const { data, error, reload } = useFetch(() => Promise.all([api.scenarios(line), api.line(line)]), [line, version]);
  useEffect(() => setSelected([]), [line]);

  const compare = useFetch(
    () => (selected.length ? Promise.all(selected.map((id) => api.scenario(id))) : Promise.resolve([])),
    [selected.join(",")],
  );

  const regenerate = async () => {
    setJobErr(null);
    try {
      const { job: id } = await api.generateScenarios([line]);
      await waitJob(id, setJob);
      setJob(null);
      setSelected([]);
      reload();
    } catch (e) {
      setJob(null);
      setJobErr(e);
    }
  };

  const points = useMemo(() => {
    if (!data) return [];
    return data[0]
      .filter((s) => s.summary)
      .map((s) => ({
        key: String(s.id),
        x: s.summary.operators,
        y: s.summary.max_load,
        label: s.code,
        color: s.origin === "auto" ? "var(--s1)" : s.origin === "manual" ? "var(--s7)" : "var(--s2)",
        ring: s.summary.overloaded > 0 ? "var(--critical)" : undefined,
        raw: s,
      }));
  }, [data]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const [rows, detail] = data;
  const tdefs = [...new Set(rows.map((r) => r.summary?.tdef).filter(Boolean))];
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 4 ? [...s.slice(1), id] : [...s, id]));

  return (
    <div>
      <PageHeader
        title={`Situations possibles — ${line}`}
        sub="Catalogue systématique des scénarios d'équilibrage : état actuel, transferts minimaux, lissage, SALBP-1/2, renforts UNI-TC, variations de cadence et analyses de sensibilité, plus vos situations enregistrées et ajustées."
        actions={
          <>
            <button className="btn" onClick={regenerate} disabled={!!job}>
              <RefreshCw size={15} /> Recalculer le catalogue
            </button>
            <Link className="btn primary" to="/equilibrage">
              <Plus size={15} /> Nouvelle situation
            </Link>
          </>
        }
      />
      {job && (
        <Card>
          <JobProgress job={job} />
        </Card>
      )}
      {jobErr && <ErrorBox error={jobErr} />}

      <div className="grid grid-2">
        <ChartCard
          title="Arbitrage effectif / charge du poste goulot"
          sub="Chaque point est une situation : plus il est bas, plus la ligne peut accélérer ; plus il est à gauche, moins il faut d'opérateurs. Cliquez pour ouvrir."
          legend={[
            { label: "Catalogue", color: "var(--s1)" },
            { label: "Utilisateur", color: "var(--s2)" },
            { label: "Ajusté manuellement", color: "var(--s7)" },
            {
              label: "Surcharge résiduelle",
              type: "icon",
              icon: (
                <svg width="14" height="14" aria-hidden="true">
                  <circle cx="7" cy="7" r="5.5" fill="none" stroke="var(--critical)" strokeWidth="1.5" />
                </svg>
              ),
            },
            { label: "Tdef", type: "line", color: "var(--critical)" },
          ]}
          table={{
            columns: [
              { key: "code", label: "Code" },
              { key: "name", label: "Situation" },
              { key: "operators", label: "Opérateurs", num: true, render: (r) => r.summary.operators },
              { key: "max_load", label: "Charge max (s)", num: true, render: (r) => num(r.summary.max_load, 2) },
            ],
            rows,
          }}
        >
          <ScatterChart
            data={points}
            height={330}
            xLabel="Opérateurs"
            yLabel="Charge max / opérateur (s)"
            yFormat={(v) => num(v, 0)}
            refLines={tdefs.map((t) => ({ value: t, label: `Tdef ${num(t, 1)} s`, color: "var(--critical)", dashed: t !== detail.tdef }))}
            onClick={(d) => nav(`/scenarios/${d.key}`)}
            tooltip={(d) => (
              <div>
                <div className="tt-title">
                  {d.raw.code} · {d.raw.name}
                </div>
                <div className="tt-row">
                  <span>Opérateurs</span>
                  <b>{d.raw.summary.operators}</b>
                </div>
                <div className="tt-row">
                  <span>Charge max</span>
                  <b>{num(d.raw.summary.max_load, 2)} s</b>
                </div>
                <div className="tt-row">
                  <span>Rendement</span>
                  <b>{pct(d.raw.summary.efficiency)}</b>
                </div>
                <div className="tt-row">
                  <span>Surcharges</span>
                  <b>
                    {d.raw.summary.overloaded} ({num(d.raw.summary.overload_total, 1)} s)
                  </b>
                </div>
                <div className="tt-row">
                  <span>Transferts</span>
                  <b>{d.raw.summary.moves}</b>
                </div>
              </div>
            )}
          />
        </ChartCard>
        <Card title="Lecture du catalogue" sub="Comment choisir une situation">
          <div className="stack small" style={{ gap: 10 }}>
            <Callout icon={Layers}>
              Les situations <b>S1–S3</b> conservent l'effectif et cherchent à supprimer les surcharges (moins de transferts, ou charges plus homogènes).
              <b> S4</b> donne la cadence maximale à effectif constant. <b>S5–S6</b> ferment des postes quand c'est possible. <b>S7–S9</b> ajoutent des
              renforts (modèle UNI-TC : plusieurs opérateurs par poste) ou recalculent l'effectif pour une autre cadence. <b>S10–S12</b> sont des
              sensibilités (fenêtre élargie, verrous S/R levés, temps LIBRE neutralisés).
            </Callout>
            <div>
              Une surcharge résiduelle signifie qu'aucune répartition respectant l'ordre synoptique, les verrous et la fenêtre de transfert ne permet de
              descendre sous la cible : il faut alors un renfort, un changement de méthode (outil, kitting) ou une modification de la gamme.
            </div>
            <div className="muted">Cochez jusqu'à 4 situations dans le tableau pour les comparer poste par poste.</div>
          </div>
        </Card>
      </div>

      <Card className="mt-16" title={`${rows.length} situations calculées`} sub="Cliquez sur une ligne pour le détail, cochez pour comparer">
        <DataTable
          rows={rows}
          onRowClick={(r) => nav(`/scenarios/${r.id}`)}
          rowClass={(r) => (selected.includes(r.id) ? "selected" : "")}
          searchKeys={["code", "name", "kind"]}
          columns={[
            {
              key: "sel",
              label: "",
              nosort: true,
              width: 30,
              render: (r) => (
                <input type="checkbox" checked={selected.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(r.id)} aria-label={`Comparer ${r.code}`} />
              ),
            },
            { key: "code", label: "Code", render: (r) => <span className="badge info">{r.code}</span>, sort: (r) => (r.code.startsWith("S") ? Number(r.code.slice(1)) : 1000 + r.id) },
            {
              key: "name",
              label: "Situation",
              render: (r) => (
                <div>
                  <div style={{ fontWeight: 600 }}>{r.name}</div>
                  <div className="tiny muted">
                    {kindLabel(meta, r.kind)} · {ORIGIN[r.origin] || r.origin} · {date(r.created_at)}
                  </div>
                </div>
              ),
            },
            { key: "operators", label: "Opér.", num: true, render: (r) => r.summary?.operators, sort: (r) => r.summary?.operators },
            { key: "tdef", label: "Tdef", num: true, render: (r) => num(r.summary?.tdef, 1), sort: (r) => r.summary?.tdef },
            { key: "efficiency", label: "Rendement", num: true, render: (r) => pct(r.summary?.efficiency), sort: (r) => r.summary?.efficiency },
            { key: "max_load", label: "Charge max", num: true, render: (r) => `${num(r.summary?.max_load, 1)} s`, sort: (r) => r.summary?.max_load },
            {
              key: "overloaded",
              label: "Surcharges",
              num: true,
              render: (r) => (
                <span className="row" style={{ gap: 5, justifyContent: "flex-end" }}>
                  {r.summary?.overloaded > 0 && <StatusIcon status="over" size={13} />}
                  {r.summary?.overloaded} · {num(r.summary?.overload_total, 1)} s
                </span>
              ),
              sort: (r) => r.summary?.overload_total,
            },
            { key: "peak", label: "Pics VT", num: true, render: (r) => r.summary?.peak_overloaded, sort: (r) => r.summary?.peak_overloaded },
            { key: "moves", label: "Transferts", num: true, render: (r) => r.summary?.moves, sort: (r) => r.summary?.moves },
            { key: "smooth", label: "Lissage", num: true, render: (r) => num(r.summary?.smoothness_index, 1), sort: (r) => r.summary?.smoothness_index },
            { key: "jph", label: "Cadence max", num: true, render: (r) => `${num(r.summary?.jph_max, 1)}`, sort: (r) => r.summary?.jph_max },
          ]}
        />
      </Card>

      {selected.length > 0 && (
        <Card
          className="mt-16"
          title="Comparaison des situations sélectionnées"
          sub="Indicateurs de ligne puis saturation poste par poste (charge / opérateur rapportée au Tdef de la situation)"
          actions={
            <button className="btn sm" onClick={() => setSelected([])}>
              <X size={13} /> Vider
            </button>
          }
        >
          {compare.error && <ErrorBox error={compare.error} />}
          {!compare.data || compare.data.length !== selected.length ? <Loading /> : <Comparison scenarios={compare.data} />}
        </Card>
      )}
    </div>
  );
}

const KPI_ROWS = [
  ["Opérateurs", "operators", (v) => v, "min"],
  ["Tdef (s)", "tdef", (v) => num(v, 1), null],
  ["Rendement", "efficiency", (v) => pct(v), "max"],
  ["Charge max (s)", "max_load", (v) => num(v, 2), "min"],
  ["Postes en surcharge", "overloaded", (v) => v, "min"],
  ["Σ dépassement (s)", "overload_total", (v) => num(v, 2), "min"],
  ["Pics VT > tolérance", "peak_overloaded", (v) => v, "min"],
  ["Indice de lissage", "smoothness_index", (v) => num(v, 1), "min"],
  ["Transferts", "moves", (v) => v, "min"],
  ["Postes fermés", "stations_closed", (v) => v, null],
  ["Cadence max (véh/h)", "jph_max", (v) => num(v, 1), "max"],
];

function Comparison({ scenarios }) {
  const stations = scenarios[0].result.stations.filter((s) => s.in_perimeter);
  const maps = scenarios.map((sc) => Object.fromEntries(sc.result.stations.map((s) => [s.id, s])));
  return (
    <div className="stack">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Indicateur</th>
              {scenarios.map((s) => (
                <th key={s.id} className="num">
                  <Link to={`/scenarios/${s.id}`}>{s.code}</Link>
                  <div className="tiny muted" style={{ fontWeight: 400, whiteSpace: "normal", maxWidth: 180, marginLeft: "auto" }}>
                    {s.name}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {KPI_ROWS.map(([label, key, f, best]) => {
              const vals = scenarios.map((s) => s.result.kpis[key]);
              const target = best === "min" ? Math.min(...vals) : best === "max" ? Math.max(...vals) : null;
              return (
                <tr key={key}>
                  <td>{label}</td>
                  {vals.map((v, i) => (
                    <td key={i} className="num" style={target !== null && v === target && new Set(vals).size > 1 ? { fontWeight: 700, color: "var(--success-text)" } : undefined}>
                      {f(v)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="table-wrap" style={{ maxHeight: 520 }}>
        <table className="table">
          <thead>
            <tr>
              <th>Poste</th>
              {scenarios.map((s) => (
                <th key={s.id} className="num">
                  {s.code}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stations.map((st) => (
              <tr key={st.id}>
                <td>
                  <b className="mono">{st.short}</b> <span className="tiny muted">{st.label}</span>
                </td>
                {maps.map((m, i) => {
                  const s = m[st.id];
                  if (!s || !s.k) return (
                    <td key={i} className="num muted">
                      fermé
                    </td>
                  );
                  const status = satStatus(s.saturation);
                  return (
                    <td key={i} className="num" style={{ background: status === "over" ? "var(--critical-soft)" : status === "warn" ? "var(--warning-soft)" : undefined }}>
                      <span className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                        {status !== "ok" && <StatusIcon status={status} size={12} />}
                        {pct(s.saturation, 0)}
                        {s.k > 1 && <b>×{s.k}</b>}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="tiny muted">
        Fond {STATUS.over.label.toLowerCase()} : charge &gt; Tdef · fond {STATUS.warn.label.toLowerCase()} · ×k : poste tenu par k opérateurs.
      </div>
    </div>
  );
}
