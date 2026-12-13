import { Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import ChartCard from "../components/charts/ChartCard";
import ColumnChart from "../components/charts/ColumnChart";
import LineChart from "../components/charts/LineChart";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, Field, JobProgress, Loading, PageHeader, Segmented, Spinner, StatTile, Tabs } from "../components/ui";
import { api, waitJob } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { date, money, num, pct } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { SERIES } from "../lib/palette";

// Lines keep a fixed colour everywhere on this page.
const lineColor = (code, codes) => SERIES[Math.max(0, codes.indexOf(code)) % SERIES.length];

export default function Analyses() {
  const [tab, setTab] = useState("takt");
  return (
    <div>
      <PageHeader
        title="Analyses & modèles"
        sub="Analyses transverses aux deux lignes : effectif nécessaire selon la cadence, et transposition des modèles de la thèse de Belgarch (HEC Montréal, 2019) — UNI-TC (plusieurs employés par station) et MULTI-C (répartition des employés entre plusieurs chaînes)."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "takt", label: "Cadence ↔ effectif" },
          { value: "unitc", label: "UNI-TC (une voie)" },
          { value: "curves", label: "Courbes TC(l)" },
          { value: "multic", label: "MULTI-C (HC1 + HC2)" },
        ]}
      />
      {tab === "takt" && <TaktTab />}
      {tab === "unitc" && <UnitcTab />}
      {tab === "curves" && <CurvesTab />}
      {tab === "multic" && <MulticTab />}
    </div>
  );
}

/* ------------------------------------------------------------------ cadence sweep */
function TaktTab() {
  const { meta } = useApp();
  const codes = meta.lines.map((l) => l.code);
  const [form, setForm] = useState({ tdef_min: 46, tdef_max: 66, step: 2, target: 1, window: 2 });
  const [job, setJob] = useState(null);
  const [err, setErr] = useState(null);
  const latest = useFetch(() => api.latestAnalysis("takt"), []);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (latest.data && !result) setResult(latest.data);
  }, [latest.data, result]);

  const run = async () => {
    setErr(null);
    try {
      const { job: id } = await api.taktSweep(form);
      const res = await waitJob(id, setJob);
      setJob(null);
      setResult({ result: res, params: form, created_at: new Date().toISOString() });
    } catch (e) {
      setJob(null);
      setErr(e);
    }
  };

  const data = useMemo(() => {
    if (!result?.result) return [];
    const byT = {};
    Object.entries(result.result).forEach(([code, rows]) =>
      rows.forEach((r) => {
        const o = (byT[r.tdef] ||= { x: r.tdef, jph: r.jph });
        o[`${code}_ops`] = r.operators;
        o[`${code}_nmin`] = r.n_min;
        o[`${code}_eff`] = r.efficiency * 100;
      }),
    );
    return Object.values(byT).sort((a, b) => a.x - b.x);
  }, [result]);

  const lines = result?.result ? Object.keys(result.result) : [];
  const tableRows = lines.flatMap((code) => result.result[code].map((r) => ({ ...r, line: code, id: `${code}-${r.tdef}` })));

  return (
    <div className="stack">
      <Card title="Effectif requis selon le temps de cycle" sub="Pour chaque Tdef, l'optimiseur « Effectif requis » ferme les postes absorbables puis ajoute des renforts jusqu'à supprimer toute surcharge, en respectant l'ordre synoptique.">
        <div className="row" style={{ alignItems: "flex-end" }}>
          <Field label="Tdef min (s)">
            <input className="input" type="number" style={{ width: 90 }} value={form.tdef_min} onChange={(e) => setForm({ ...form, tdef_min: Number(e.target.value) })} />
          </Field>
          <Field label="Tdef max (s)">
            <input className="input" type="number" style={{ width: 90 }} value={form.tdef_max} onChange={(e) => setForm({ ...form, tdef_max: Number(e.target.value) })} />
          </Field>
          <Field label="Pas (s)">
            <input className="input" type="number" style={{ width: 80 }} step={0.5} value={form.step} onChange={(e) => setForm({ ...form, step: Number(e.target.value) })} />
          </Field>
          <Field label="Cible (% Tdef)">
            <input className="input" type="number" style={{ width: 90 }} value={Math.round(form.target * 100)} onChange={(e) => setForm({ ...form, target: Number(e.target.value) / 100 })} />
          </Field>
          <Field label="Fenêtre (pas)">
            <input className="input" type="number" style={{ width: 80 }} value={form.window} onChange={(e) => setForm({ ...form, window: Number(e.target.value) })} />
          </Field>
          <button className="btn primary" onClick={run} disabled={!!job}>
            {job ? <Spinner /> : <Play size={15} />} Lancer le balayage
          </button>
          {result?.created_at && <span className="muted small">Dernier calcul : {date(result.created_at)}</span>}
        </div>
        {job && (
          <div className="mt-16">
            <JobProgress job={job} />
          </div>
        )}
        {err && <ErrorBox error={err} />}
      </Card>
      {latest.loading && !result && <Loading />}
      {data.length > 0 && (
        <>
          <div className="grid grid-2">
            <ChartCard
              title="Opérateurs nécessaires"
              sub="Trait plein : effectif calculé · tirets : minimum théorique ⌈Σ TTM / Tdef⌉"
              legend={lines.flatMap((c) => [
                { label: `${c} effectif`, type: "line", color: lineColor(c, codes) },
                { label: `${c} minimum`, type: "dash", color: lineColor(c, codes) },
              ])}
            >
              <LineChart
                data={data}
                xLabel="Tdef (s)"
                yLabel="Opérateurs"
                yMinZero={false}
                yFormat={(v) => num(v, 0)}
                series={lines.flatMap((c) => [
                  { key: `${c}_ops`, label: `${c} effectif`, color: lineColor(c, codes) },
                  { key: `${c}_nmin`, label: `${c} minimum`, color: lineColor(c, codes), dashed: true },
                ])}
              />
            </ChartCard>
            <ChartCard title="Rendement d'équilibrage" sub="Σ TTM / (opérateurs × Tdef)" legend={lines.map((c) => ({ label: c, type: "line", color: lineColor(c, codes) }))}>
              <LineChart
                data={data}
                xLabel="Tdef (s)"
                yLabel="Rendement (%)"
                yMinZero={false}
                yFormat={(v) => `${num(v, 0)} %`}
                series={lines.map((c) => ({ key: `${c}_eff`, label: c, color: lineColor(c, codes) }))}
              />
            </ChartCard>
          </div>
          <Card title="Détail du balayage">
            <DataTable
              rows={tableRows}
              pageSize={24}
              columns={[
                { key: "line", label: "Ligne" },
                { key: "tdef", label: "Tdef (s)", num: true, render: (r) => num(r.tdef, 1) },
                { key: "jph", label: "Cadence (véh/h)", num: true, render: (r) => num(r.jph, 1) },
                { key: "operators", label: "Opérateurs", num: true },
                { key: "n_min", label: "Minimum théorique", num: true },
                { key: "efficiency", label: "Rendement", num: true, render: (r) => pct(r.efficiency) },
                { key: "max_load", label: "Charge max (s)", num: true, render: (r) => num(r.max_load, 1) },
                { key: "overloaded", label: "Surcharges", num: true },
                { key: "moves", label: "Transferts", num: true },
              ]}
            />
          </Card>
        </>
      )}
      {!latest.loading && !data.length && !job && <Card><div className="empty">Aucun balayage enregistré : lancez le calcul (≈ 10 à 30 s).</div></Card>}
    </div>
  );
}

/* ------------------------------------------------------------------ UNI-TC */
function UnitcTab() {
  const { line } = useApp();
  const syn = useFetch(() => api.synoptique(line), [line]);
  const lanes = (syn.data?.lanes || []).filter((l) => Object.values(l.groups).some((g) => g.length));
  const [lane, setLane] = useState(null);
  const [form, setForm] = useState({ ne: "", nsmin: "", kmax: 2 });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const current = lanes.find((l) => l.side === lane) || lanes[0];

  const run = async (over = {}) => {
    if (!current) return;
    setBusy(true);
    setErr(null);
    try {
      const f = { ...form, ...over };
      const r = await api.unitc({
        line,
        lane: current.side,
        ne: f.ne === "" ? undefined : Number(f.ne),
        nsmin: f.nsmin === "" ? undefined : Number(f.nsmin),
        kmax: f.kmax === "" ? undefined : Number(f.kmax),
      });
      setRes(r);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (current) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.side, line]);

  if (syn.error) return <ErrorBox error={syn.error} />;
  if (!syn.data) return <Loading />;

  const stData = res?.feasible
    ? res.stations.map((s, i) => ({
        key: String(i),
        label: `P${i + 1}`,
        segments: [{ key: "tc", value: s.tc, color: "var(--s1)", label: "Temps / employé" }],
        note: s.k > 1 ? `×${s.k}` : undefined,
        raw: s,
      }))
    : [];

  return (
    <div className="stack">
      <Callout>
        <b>UNI-TC</b> : une chaîne, un seul type de produit (ici la charge TTM mixte), plusieurs employés possibles par station. Pour un nombre total
        d'employés NE et un nombre minimal de stations NSmin, le modèle découpe la séquence synoptique des unités du côté choisi en stations consécutives
        et répartit les employés pour minimiser le temps de cycle TC = max (temps station / employés). Résolution exacte : dichotomie sur TC +
        programmation dynamique. Les positions physiques, les verrous et les charges fixes ne sont pas imposés : c'est la borne théorique du côté.
      </Callout>
      <Card>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <Field label="Côté (voie)">
            <Segmented value={current?.side} onChange={(v) => setLane(v)} options={lanes.map((l) => ({ value: l.side, label: l.label }))} />
          </Field>
          <Field label="NE employés" hint="vide = effectif actuel">
            <input className="input" type="number" style={{ width: 100 }} value={form.ne} onChange={(e) => setForm({ ...form, ne: e.target.value })} />
          </Field>
          <Field label="NSmin stations" hint="vide = postes actuels">
            <input className="input" type="number" style={{ width: 100 }} value={form.nsmin} onChange={(e) => setForm({ ...form, nsmin: e.target.value })} />
          </Field>
          <Field label="k max / station">
            <input className="input" type="number" style={{ width: 90 }} value={form.kmax} onChange={(e) => setForm({ ...form, kmax: e.target.value })} />
          </Field>
          <button className="btn primary" onClick={() => run()} disabled={busy}>
            {busy ? <Spinner /> : <Play size={15} />} Résoudre
          </button>
        </div>
        {err && <ErrorBox error={err} />}
      </Card>
      {res && !res.feasible && <Callout kind="warn">{res.message || "Aucune solution réalisable."}</Callout>}
      {res?.feasible && (
        <>
          <div className="grid grid-4">
            <StatTile label="Temps de cycle optimal TC" value={num(res.tc, 2)} unit="s" foot={<span>Tdef {num(res.tdef, 0)} s · borne {num(res.lower_bound, 2)} s</span>} />
            <StatTile label="Stations ouvertes" value={res.ns} foot={<span>actuellement {res.current_stations}</span>} />
            <StatTile label="Employés" value={res.employees} foot={<span>NE = {res.ne}, NSmin = {res.nsmin}</span>} />
            <StatTile label="Contenu de travail" value={num(res.total_time, 1)} unit="s" foot={<span>{res.units} unités ordonnées</span>} />
          </div>
          <div className="grid grid-2">
            <ChartCard
              title="Charge par employé des stations optimales"
              sub="Stations P1…Pn dans l'ordre synoptique ; ×k = binôme"
              legend={[
                { label: "Temps station / employés", color: "var(--s1)" },
                { label: "TC optimal", type: "dash", color: "var(--text-2)" },
                { label: "Tdef", type: "line", color: "var(--critical)" },
              ]}
              table={{
                columns: [
                  { key: "i", label: "Station", render: (r) => `P${r.i + 1}` },
                  { key: "tasks", label: "Unités", num: true },
                  { key: "time", label: "Temps (s)", num: true, render: (r) => num(r.time, 2) },
                  { key: "k", label: "Employés", num: true },
                  { key: "tc", label: "Temps / employé", num: true, render: (r) => num(r.tc, 2) },
                  { key: "origins", label: "Postes d'origine", render: (r) => (r.origins || []).join(", ") },
                ],
                rows: res.stations.map((s, i) => ({ ...s, i })),
              }}
            >
              <ColumnChart
                data={stData}
                height={280}
                yLabel="Temps / employé (s)"
                refLines={[
                  { value: res.tdef, label: `Tdef ${num(res.tdef, 0)}`, color: "var(--critical)" },
                  { value: res.tc, label: `TC ${num(res.tc, 1)}`, color: "var(--text-2)", dashed: true },
                ]}
                tooltip={(d) => (
                  <div>
                    <div className="tt-title">Station {d.label}</div>
                    <div className="tt-row">
                      <span>Unités</span>
                      <b>{d.raw.tasks}</b>
                    </div>
                    <div className="tt-row">
                      <span>Temps station</span>
                      <b>{num(d.raw.time, 2)} s</b>
                    </div>
                    <div className="tt-row">
                      <span>Employés</span>
                      <b>{d.raw.k}</b>
                    </div>
                    <div className="tt-row">
                      <span>Postes d'origine</span>
                      <b>{(d.raw.origins || []).join(", ")}</b>
                    </div>
                  </div>
                )}
              />
            </ChartCard>
            <div className="stack">
              <ChartCard title="Sensibilité au nombre d'employés NE" sub="TC optimal quand on ajoute des employés (NSmin fixé)" legend={null}>
                <LineChart
                  data={(res.sensitivity_ne || []).map((p) => ({ x: p.ne, tc: p.tc }))}
                  series={[{ key: "tc", label: "TC (s)", color: "var(--s1)" }]}
                  xLabel="Employés NE"
                  yLabel="TC (s)"
                  height={210}
                  refLines={[{ value: res.tdef, label: "Tdef", color: "var(--critical)" }]}
                />
              </ChartCard>
              <ChartCard title="Sensibilité au nombre minimal de stations NSmin" sub="Moins de stations imposées = plus de liberté de découpage" legend={null}>
                <LineChart
                  data={(res.sensitivity_nsmin || []).map((p) => ({ x: p.nsmin, tc: p.tc }))}
                  series={[{ key: "tc", label: "TC (s)", color: "var(--s1)" }]}
                  xLabel="NSmin"
                  yLabel="TC (s)"
                  height={210}
                  yMinZero={false}
                />
              </ChartCard>
            </div>
          </div>
          <Card title="Découpage détaillé" sub="Unités affectées à chaque station optimale">
            <DataTable
              rows={res.stations.map((s, i) => ({ ...s, id: i }))}
              columns={[
                { key: "id", label: "Station", render: (s) => <b>P{s.id + 1}</b> },
                { key: "k", label: "Employés", num: true },
                { key: "time", label: "Temps (s)", num: true, render: (s) => num(s.time, 2) },
                { key: "tc", label: "Temps / employé", num: true, render: (s) => num(s.tc, 2) },
                { key: "origins", label: "Postes d'origine", render: (s) => <span className="mono small">{(s.origins || []).join(" · ")}</span> },
                {
                  key: "ops",
                  label: "Première → dernière unité",
                  nosort: true,
                  render: (s) =>
                    s.ops?.length ? (
                      <span className="small">
                        <span className="mono">{s.ops[0].code}</span> {s.ops[0].label} → <span className="mono">{s.ops[s.ops.length - 1].code}</span>{" "}
                        {s.ops[s.ops.length - 1].label}
                      </span>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ TC(l) curves */
function CurvesTab() {
  const { meta } = useApp();
  const codes = meta.lines.map((l) => l.code);
  const [mode, setMode] = useState("actuel");
  const [extra, setExtra] = useState(6);
  const { data, error, loading } = useFetch(() => api.curves({ extra, nsmin_mode: mode }), [mode, extra]);
  const [sel, setSel] = useState(null);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading label="Calcul des courbes UNI-TC…" />;
  const lines = Object.keys(data);
  const chartData = (() => {
    const byL = {};
    lines.forEach((c) =>
      data[c].points.forEach((p) => {
        (byL[p.l] ||= { x: p.l })[c] = p.tc;
      }),
    );
    return Object.values(byL).sort((a, b) => a.x - b.x);
  })();
  const shown = sel && data[sel] ? sel : lines[0];
  const laneRows = Object.entries(data[shown].lanes).map(([L, v]) => ({ id: L, side: L, ...v }));

  return (
    <div className="stack" style={{ opacity: loading ? 0.6 : 1 }}>
      <Callout>
        Courbe TC(l) de chaque ligne : temps de cycle minimal atteignable avec l employés, obtenu en résolvant UNI-TC sur chaque côté et en affectant
        chaque employé supplémentaire au côté goulot. Ces courbes sont les données d'entrée du modèle MULTI-C.
      </Callout>
      <Card>
        <div className="row">
          <Field label="NSmin">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "actuel", label: "Postes actuels" },
                { value: "libre", label: "Minimum théorique" },
              ]}
            />
          </Field>
          <Field label="Employés supplémentaires par côté">
            <input className="input" type="number" min={1} max={12} style={{ width: 90 }} value={extra} onChange={(e) => setExtra(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} />
          </Field>
        </div>
      </Card>
      <ChartCard
        title="Temps de cycle minimal selon l'effectif"
        sub="Une courbe par ligne ; la ligne rouge rappelle le Tdef actuel"
        legend={[...lines.map((c) => ({ label: c, type: "line", color: lineColor(c, codes) })), { label: "Tdef", type: "line", color: "var(--critical)" }]}
        table={{
          columns: [{ key: "x", label: "Employés" }, ...lines.map((c) => ({ key: c, label: `${c} TC (s)`, num: true, render: (r) => num(r[c], 2) }))],
          rows: chartData,
        }}
      >
        <LineChart
          data={chartData}
          xLabel="Employés l"
          yLabel="TC (s)"
          height={300}
          yMinZero={false}
          series={lines.map((c) => ({ key: c, label: c, color: lineColor(c, codes) }))}
          refLines={[{ value: data[lines[0]].tdef, label: `Tdef ${num(data[lines[0]].tdef, 0)}`, color: "var(--critical)" }]}
        />
      </ChartCard>
      <Card title="Détail par côté" actions={<Segmented value={shown} onChange={setSel} options={lines.map((c) => ({ value: c, label: c }))} />}>
        <DataTable
          rows={laneRows}
          columns={[
            { key: "side", label: "Côté" },
            { key: "stations_now", label: "Postes actuels", num: true },
            { key: "nsmin", label: "NSmin", num: true },
            { key: "work", label: "Contenu (s)", num: true, render: (r) => num(r.work, 1) },
            {
              key: "points",
              label: "TC selon les employés du côté",
              nosort: true,
              render: (r) => (
                <span className="small num">
                  {r.points.map((p) => `${p.e} → ${num(p.tc, 1)} s`).join("   ·   ")}
                </span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ MULTI-C */
function MulticTab() {
  const { meta } = useApp();
  const codes = meta.lines.map((l) => l.code);
  const [form, setForm] = useState({ th: 12, mode: "independant", ne: "", nu: {}, necmin: {}, delai: {} });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const run = async (f = form) => {
    setBusy(true);
    setErr(null);
    try {
      const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== null && v !== undefined));
      const r = await api.multic({
        th: f.th,
        mode: f.mode,
        ne: f.ne === "" ? undefined : Number(f.ne),
        nu: clean(f.nu),
        necmin: clean(f.necmin),
        delai: clean(f.delai),
      });
      setRes(r);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLineField = (field, code, v) => setForm({ ...form, [field]: { ...form[field], [code]: v } });
  const best = res?.result?.best;
  const sens = (res?.sensitivity || []).filter((s) => s.feasible).map((s) => ({ x: s.ne, cost: s.cost, cu: s.cu, tcm: s.tcm }));

  return (
    <div className="stack">
      <Callout>
        <b>MULTI-C</b> : plusieurs chaînes partagent un effectif total NE. Chaque ligne a sa courbe TC(l) ; le modèle choisit l'effectif de chaque ligne
        qui minimise le coût de main-d'œuvre Σ TC·l·NU·TH / 3600 pour produire NU véhicules par ligne, sous contraintes d'effectif minimal (NECmin) et de
        délai de production (TPR = TC·NU / 3600 ≤ délai). Mode « commun » : les lignes sont synchronisées sur un temps de cycle unique.
      </Callout>
      <Card>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <Field label="Taux horaire TH (€/h)">
            <input className="input" type="number" style={{ width: 110 }} value={form.th} onChange={(e) => setForm({ ...form, th: Number(e.target.value) })} />
          </Field>
          <Field label="Effectif disponible NE" hint={res ? `plage ${res.range[0]}–${res.range[1]}` : ""}>
            <input className="input" type="number" style={{ width: 120 }} value={form.ne} placeholder={res ? String(res.range[1]) : ""} onChange={(e) => setForm({ ...form, ne: e.target.value })} />
          </Field>
          <Field label="Cadence">
            <Segmented
              value={form.mode}
              onChange={(v) => setForm({ ...form, mode: v })}
              options={[
                { value: "independant", label: "Indépendante" },
                { value: "commun", label: "Commune" },
              ]}
            />
          </Field>
          <button className="btn primary" onClick={() => run()} disabled={busy}>
            {busy ? <Spinner /> : <Play size={15} />} Optimiser
          </button>
        </div>
        <div className="table-wrap mt-16">
          <table className="table">
            <thead>
              <tr>
                <th>Ligne</th>
                <th>Volume NU (véhicules)</th>
                <th>Effectif minimal NECmin</th>
                <th>Délai max (h)</th>
              </tr>
            </thead>
            <tbody>
              {codes.map((c) => (
                <tr key={c}>
                  <td>
                    <b>{c}</b>
                  </td>
                  <td>
                    <input className="input" type="number" style={{ width: 140 }} placeholder={res ? String(res.nu?.[c] ?? "") : ""} value={form.nu[c] ?? ""} onChange={(e) => setLineField("nu", c, e.target.value)} />
                  </td>
                  <td>
                    <input className="input" type="number" style={{ width: 110 }} placeholder="0" value={form.necmin[c] ?? ""} onChange={(e) => setLineField("necmin", c, e.target.value)} />
                  </td>
                  <td>
                    <input className="input" type="number" style={{ width: 110 }} placeholder="aucun" value={form.delai[c] ?? ""} onChange={(e) => setLineField("delai", c, e.target.value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {err && <ErrorBox error={err} />}
      </Card>
      {res && !best && <Callout kind="warn">Aucune répartition réalisable avec ces contraintes (effectif ou délais trop serrés).</Callout>}
      {best && (
        <>
          <div className="grid grid-4">
            <StatTile label="Coût total optimal" value={money(best.cost)} foot={<span>{num(best.cu, 3)} € par véhicule</span>} />
            <StatTile label="Employés affectés" value={best.l_total} foot={<span>sur {res.result.ne} disponibles</span>} />
            <StatTile label="TC moyen" value={num(best.tcm, 2)} unit="s" foot={<span>NEC moyen {num(best.necm, 1)}</span>} />
            <StatTile
              label="Répartition"
              value={Object.entries(best.lines)
                .map(([c, d]) => `${c} ${d.l}`)
                .join(" · ")}
              foot={<span>{form.mode === "commun" ? "cadence commune" : "cadences indépendantes"}</span>}
            />
          </div>
          <div className="grid grid-2">
            <Card title="Répartition optimale par ligne">
              <table className="table">
                <thead>
                  <tr>
                    <th>Ligne</th>
                    <th className="num">Employés</th>
                    <th className="num">TC (s)</th>
                    <th className="num">Temps de production (h)</th>
                    <th className="num">Coût</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(best.lines).map(([c, d]) => (
                    <tr key={c}>
                      <td>
                        <b>{c}</b>
                      </td>
                      <td className="num">{d.l}</td>
                      <td className="num">{num(d.tc_effectif ?? d.tc, 2)}</td>
                      <td className="num">{num(d.tpr_h, 1)}</td>
                      <td className="num">{money(d.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="card-title mt-16" style={{ fontSize: 13 }}>
                Meilleures alternatives
              </div>
              <div className="table-wrap mt-8" style={{ maxHeight: 260 }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th className="num">Employés</th>
                      {codes.map((c) => (
                        <th key={c} className="num">
                          {c}
                        </th>
                      ))}
                      <th className="num">TC moyen</th>
                      <th className="num">Coût</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.result.top.map((t, i) => (
                      <tr key={i} className={i === 0 ? "selected" : ""}>
                        <td className="num">{t.l_total}</td>
                        {codes.map((c) => (
                          <td key={c} className="num">
                            {t.lines[c]?.l} · {num(t.lines[c]?.tc, 1)} s
                          </td>
                        ))}
                        <td className="num">{num(t.tcm, 2)}</td>
                        <td className="num">{money(t.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <div className="stack">
              <ChartCard title="Coût optimal selon l'effectif disponible NE" sub="Sensibilité (thèse, figure du coût total en fonction de NE)" legend={null}>
                <LineChart data={sens} series={[{ key: "cost", label: "Coût (€)", color: "var(--s1)" }]} xLabel="NE" yLabel="Coût (€)" yMinZero={false} yFormat={(v) => num(v / 1000, 0) + " k"} height={220} />
              </ChartCard>
              <ChartCard title="Temps de cycle moyen selon NE" legend={null}>
                <LineChart data={sens} series={[{ key: "tcm", label: "TC moyen (s)", color: "var(--s2)" }]} xLabel="NE" yLabel="TC moyen (s)" yMinZero={false} height={220} />
              </ChartCard>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
