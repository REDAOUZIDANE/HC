import { Activity, AlertOctagon, Boxes, Clock, Gauge, Layers, Play, Timer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import ChartCard from "../components/charts/ChartCard";
import ColumnChart from "../components/charts/ColumnChart";
import LineChart from "../components/charts/LineChart";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, Field, JobProgress, Loading, PageHeader, Segmented, Spinner, StatTile } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { num, pct } from "../lib/format";
import { useFetch, useLocalState } from "../lib/hooks";

const DEFAULTS = { n_cars: 600, drift: 5.6, cv: 0.05, seed: 42, sequencing: "aleatoire", use_peak: false };

export default function Simulation() {
  const { line, setLine, version } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [scenario, setScenario] = useState(params.get("scenario") || "");
  const [form, setForm] = useLocalState("equiligne.sim", DEFAULTS);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [batch, setBatch] = useState(null);
  const [batchJob, setBatchJob] = useState(null);
  const f = { ...DEFAULTS, ...form };

  // a link may target another line (?line=HC2&scenario=…): switch the app before running
  const urlLine = params.get("line");
  const [booted, setBooted] = useState(!urlLine || urlLine === line);
  useEffect(() => {
    if (urlLine && urlLine !== line) setLine(urlLine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!booted && (!urlLine || line === urlLine)) setBooted(true);
  }, [line, booted, urlLine]);

  const { data: scenarios } = useFetch(() => api.scenarios(line), [line, version]);
  const listReady = !!scenarios && (scenarios.length === 0 || scenarios[0].line === line);

  const payload = (scId) => ({
    line,
    scenario_id: scId || null,
    n_cars: f.n_cars,
    drift: f.drift,
    cv: f.cv,
    seed: f.seed,
    sequencing: f.sequencing,
    use_peak: f.use_peak,
  });

  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setRes(await api.simulate(payload(scenario)));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const runAll = async () => {
    if (!scenarios) return;
    setErr(null);
    const list = scenarios.filter((s) => s.kind !== "baseline");
    const out = [];
    try {
      const base = await api.simulate(payload(null));
      out.push({ id: "base", code: "S0", name: "État actuel (EQUINOX)", operators: null, ...pick(base) });
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        setBatchJob({ progress: (i + 1) / (list.length + 1), message: `${s.code} · ${s.name}` });
        const r = await api.simulate(payload(s.id));
        out.push({ id: s.id, code: s.code, name: s.name, operators: s.summary?.operators, ...pick(r) });
      }
      setBatch(out);
    } catch (e) {
      setErr(e);
    } finally {
      setBatchJob(null);
    }
  };

  useEffect(() => {
    setRes(null);
    setBatch(null);
  }, [line]);

  useEffect(() => {
    if (!booted || !listReady) return;
    if (scenario && !scenarios.some((s) => String(s.id) === String(scenario))) {
      setScenario("");
      return;
    }
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booted, listReady, line, scenario]);

  const top = useMemo(() => (res ? [...res.stations].filter((s) => s.stop_time > 0).sort((a, b) => b.stop_time - a.stop_time).slice(0, 15) : []), [res]);

  return (
    <div>
      <PageHeader
        title={`Simulation stochastique — ${line}`}
        sub="Simulation cycle par cycle d'une ligne synchrone multi-modèles : séquence de véhicules tirée du mix (familles, motorisation, direction), VT compatibles tirés à chaque poste, variabilité des temps, glissement des opérateurs dans le pas suivant et arrêts de chaîne."
        actions={
          <Link className="btn primary" to={`/simulation-3d?line=${line}${scenario ? `&scenario=${scenario}` : ""}`}>
            <Boxes size={15} /> Voir en 3D
          </Link>
        }
      />
      <Card>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <Field label="Situation simulée" style={{ minWidth: 300, flex: 1 }}>
            <select className="select input" value={scenario} onChange={(e) => setScenario(e.target.value)}>
              <option value="">S0 · État actuel (EQUINOX)</option>
              {(scenarios || [])
                .filter((s) => s.kind !== "baseline")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Véhicules">
            <input className="input" type="number" style={{ width: 100 }} min={50} max={20000} value={f.n_cars} onChange={(e) => setForm({ ...f, n_cars: Number(e.target.value) })} />
          </Field>
          <Field label="Zone de glissement D (s)" hint="Dépassement toléré avant arrêt">
            <input className="input" type="number" style={{ width: 120 }} step={0.5} min={0} value={f.drift} onChange={(e) => setForm({ ...f, drift: Number(e.target.value) })} />
          </Field>
          <Field label="Variabilité (CV %)">
            <input className="input" type="number" style={{ width: 100 }} min={0} max={50} value={Math.round(f.cv * 100)} onChange={(e) => setForm({ ...f, cv: Number(e.target.value) / 100 })} />
          </Field>
          <Field label="Graine">
            <input className="input" type="number" style={{ width: 90 }} value={f.seed} onChange={(e) => setForm({ ...f, seed: Number(e.target.value) })} />
          </Field>
          <Field label="Séquencement">
            <Segmented
              value={f.sequencing}
              onChange={(v) => setForm({ ...f, sequencing: v })}
              options={[
                { value: "aleatoire", label: "Aléatoire" },
                { value: "lisse", label: "Lissé" },
              ]}
            />
          </Field>
          <label className="check" style={{ marginBottom: 8 }}>
            <input type="checkbox" checked={f.use_peak} onChange={(e) => setForm({ ...f, use_peak: e.target.checked })} />
            Charges de pointe (pic VT)
          </label>
          <button className="btn primary" onClick={run} disabled={busy}>
            {busy ? <Spinner /> : <Play size={15} />} Simuler
          </button>
          <button className="btn" onClick={runAll} disabled={!!batchJob || !scenarios}>
            <Layers size={15} /> Simuler toutes les situations
          </button>
        </div>
        {batchJob && (
          <div className="mt-16">
            <JobProgress job={batchJob} />
          </div>
        )}
      </Card>
      {err && <ErrorBox error={err} />}

      {batch && (
        <div className="mt-16">
          <ChartCard
            title="Cadence réelle simulée de toutes les situations"
            sub={`Mêmes véhicules, même graine (${f.seed}), D = ${num(f.drift, 1)} s, CV ${pct(f.cv, 0)} — cadence nominale ${num(batch[0]?.jph_theoretical, 0)} véh/h`}
            legend={[
              { label: "Cadence simulée", color: "var(--s1)" },
              { label: "Cadence nominale", type: "line", color: "var(--critical)" },
            ]}
            table={{
              columns: [
                { key: "code", label: "Code" },
                { key: "name", label: "Situation" },
                { key: "operators", label: "Opérateurs", num: true, render: (r) => r.operators ?? "—" },
                { key: "jph_sim", label: "Cadence (véh/h)", num: true, render: (r) => num(r.jph_sim, 1) },
                { key: "stops", label: "Arrêts", num: true },
                { key: "stop_share", label: "Temps d'arrêt", num: true, render: (r) => pct(r.stop_share) },
              ],
              rows: batch,
            }}
          >
            <ColumnChart
              data={batch.map((b) => ({
                key: String(b.id),
                label: b.code,
                segments: [{ key: "jph", value: b.jph_sim, color: "var(--s1)", label: "Cadence simulée" }],
                raw: b,
              }))}
              height={260}
              yLabel="Véhicules / heure"
              refLines={[{ value: batch[0]?.jph_theoretical || 60, label: "Nominal", color: "var(--critical)" }]}
              onClick={(d) => d.raw.id !== "base" && setScenario(String(d.raw.id))}
              tooltip={(d) => (
                <div>
                  <div className="tt-title">
                    {d.raw.code} · {d.raw.name}
                  </div>
                  <div className="tt-row">
                    <span>Cadence simulée</span>
                    <b>{num(d.raw.jph_sim, 1)} véh/h</b>
                  </div>
                  <div className="tt-row">
                    <span>Arrêts de chaîne</span>
                    <b>{d.raw.stops}</b>
                  </div>
                  <div className="tt-row">
                    <span>Part du temps arrêté</span>
                    <b>{pct(d.raw.stop_share)}</b>
                  </div>
                  {d.raw.operators && (
                    <div className="tt-row">
                      <span>Opérateurs</span>
                      <b>{d.raw.operators}</b>
                    </div>
                  )}
                </div>
              )}
            />
          </ChartCard>
        </div>
      )}

      {!res && busy && <Loading label="Simulation…" />}
      {res && (
        <div className="stack mt-16" style={{ opacity: busy ? 0.6 : 1 }}>
          <div className="grid grid-6">
            <StatTile icon={Activity} label="Cadence simulée" value={num(res.jph_sim, 1)} unit="véh/h" foot={<span>nominale {num(res.jph_theoretical, 0)} véh/h</span>} />
            <StatTile icon={Gauge} label="Taux de marche" value={pct(res.rate_ratio)} foot={<span>cadence réelle / théorique</span>} />
            <StatTile icon={AlertOctagon} label="Arrêts de chaîne" value={num(res.stops, 0)} foot={<span>pour {num(res.n_cars, 0)} véhicules</span>} />
            <StatTile icon={Clock} label="Temps d'arrêt" value={num(res.stop_time / 60, 1)} unit="min" foot={<span>{pct(res.stop_share)} du temps</span>} />
            <StatTile icon={Timer} label="Durée simulée" value={num(res.total_time_min / 60, 2)} unit="h" foot={<span>Tdef {num(res.tdef, 0)} s · D {num(res.drift, 1)} s</span>} />
            <StatTile label="Situation" value={res.scenario.code} foot={<span className="small">{res.scenario.name}</span>} />
          </div>
          {res.stops > res.n_cars * 0.5 && (
            <Callout kind="warn">
              La ligne s'arrête presque à chaque cycle : au moins un poste a une charge moyenne supérieure à Tdef + D. Comparez avec les situations
              équilibrées (S1, S7, S8…) via « Simuler toutes les situations ».
            </Callout>
          )}
          <div className="grid grid-2">
            <ChartCard title="Production cumulée" sub="Véhicules sortis en fonction du temps (min)" legend={null}>
              <LineChart
                data={res.timeline.map((p) => ({ x: p.t, cars: p.cars }))}
                series={[{ key: "cars", label: "Véhicules produits", color: "var(--s1)" }]}
                xLabel="Temps (min)"
                yLabel="Véhicules"
                xFormat={(v) => num(v, 0)}
                yFormat={(v) => num(v, 0)}
                markers="none"
              />
            </ChartCard>
            <ChartCard title="Temps d'arrêt cumulé" sub="Somme des arrêts de chaîne (s) au fil des cycles" legend={null}>
              <LineChart
                data={res.timeline.map((p) => ({ x: p.cycle, stop: p.stop_time }))}
                series={[{ key: "stop", label: "Arrêt cumulé (s)", color: "var(--s2)" }]}
                xLabel="Cycle"
                yLabel="Secondes"
                yFormat={(v) => num(v, 0)}
                markers="none"
              />
            </ChartCard>
          </div>
          <ChartCard
            title="Postes à l'origine des arrêts"
            sub="Temps d'arrêt provoqué par chaque poste (le poste le plus en retard déclenche l'arrêt)"
            legend={null}
            table={{
              columns: [
                { key: "short", label: "Poste" },
                { key: "stops", label: "Arrêts", num: true },
                { key: "stop_time", label: "Temps d'arrêt (s)", num: true, render: (r) => num(r.stop_time, 1) },
                { key: "drift_rate", label: "Glissements", num: true, render: (r) => pct(r.drift_rate) },
              ],
              rows: top,
            }}
          >
            {top.length ? (
              <ColumnChart
                data={top.map((s) => ({ key: String(s.id), label: s.short, segments: [{ key: "t", value: s.stop_time, color: "var(--s1)" }], raw: s }))}
                height={250}
                yLabel="Temps d'arrêt (s)"
                onClick={(d) => nav(`/postes/${d.raw.id}`)}
                tooltip={(d) => <StationTip s={d.raw} tdef={res.tdef} />}
              />
            ) : (
              <div className="empty">Aucun arrêt de chaîne sur la période simulée.</div>
            )}
          </ChartCard>
          <ChartCard
            title="Taux de glissement par poste"
            sub="Part des véhicules pour lesquels l'opérateur termine après Tdef (il suit le véhicule dans le pas suivant)"
            legend={null}
          >
            <ColumnChart
              data={res.stations.map((s) => ({
                key: String(s.id),
                label: s.short,
                segments: [{ key: "d", value: s.drift_rate * 100, color: "var(--s1)" }],
                raw: s,
              }))}
              height={250}
              unit="%"
              yLabel="Glissements (%)"
              onClick={(d) => nav(`/postes/${d.raw.id}`)}
              tooltip={(d) => <StationTip s={d.raw} tdef={res.tdef} />}
            />
          </ChartCard>
          <Card title="Statistiques par poste">
            <DataTable
              rows={res.stations}
              onRowClick={(s) => nav(`/postes/${s.id}`)}
              initialSort={{ key: "stop_time", dir: "desc" }}
              columns={[
                { key: "short", label: "Poste", render: (s) => <b className="mono">{s.short}</b> },
                { key: "k", label: "Opér.", num: true },
                { key: "ttm", label: "TTM (s)", num: true, render: (s) => num(s.ttm, 1) },
                { key: "mean_work", label: "Travail moyen (s)", num: true, render: (s) => num(s.mean_work, 1) },
                { key: "p95_work", label: "P95 (s)", num: true, render: (s) => num(s.p95_work, 1) },
                { key: "max_work", label: "Max (s)", num: true, render: (s) => num(s.max_work, 1) },
                { key: "utilization", label: "Occupation", num: true, render: (s) => pct(s.utilization) },
                { key: "drift_rate", label: "Glissements", num: true, render: (s) => pct(s.drift_rate) },
                { key: "stops", label: "Arrêts", num: true },
                { key: "stop_time", label: "Arrêt (s)", num: true, render: (s) => num(s.stop_time, 1) },
                { key: "max_lateness", label: "Retard max (s)", num: true, render: (s) => num(s.max_lateness, 1) },
              ]}
            />
          </Card>
        </div>
      )}
    </div>
  );
}

function pick(r) {
  return { jph_sim: r.jph_sim, jph_theoretical: r.jph_theoretical, stops: r.stops, stop_share: r.stop_share, stop_time: r.stop_time };
}

function StationTip({ s, tdef }) {
  return (
    <div>
      <div className="tt-title">{s.short}</div>
      <div className="tt-row">
        <span>Travail moyen / P95</span>
        <b>
          {num(s.mean_work, 1)} / {num(s.p95_work, 1)} s
        </b>
      </div>
      <div className="tt-row">
        <span>Occupation</span>
        <b>{pct(s.utilization)}</b>
      </div>
      <div className="tt-row">
        <span>Glissements</span>
        <b>{pct(s.drift_rate)}</b>
      </div>
      <div className="tt-row">
        <span>Arrêts provoqués</span>
        <b>
          {s.stops} ({num(s.stop_time, 0)} s)
        </b>
      </div>
      <div className="tt-row">
        <span>Tdef</span>
        <b>{num(tdef, 0)} s</b>
      </div>
    </div>
  );
}
