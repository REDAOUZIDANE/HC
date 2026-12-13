import { Boxes, FileText, Play, Save, Trophy } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ChartCard from "../components/charts/ChartCard";
import ScatterChart from "../components/charts/ScatterChart";
import DataTable from "../components/DataTable";
import { Callout, Card, Empty, ErrorBox, Field, JobProgress, Loading, PageHeader, Segmented, StatTile } from "../components/ui";
import { api, waitJob } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { date, num, pct, signed } from "../lib/format";
import { useLocalState } from "../lib/hooks";

const FAMILY = {
  catalogue: { label: "Catalogue S0–S12", color: "var(--s1)" },
  robuste: { label: "Variantes robustes (pics VT ≤ Tdef + D)", color: "var(--s2)" },
  utilisateur: { label: "Vos scénarios", color: "var(--s7)" },
};
const DEFAULT_WEIGHTS = { jph: 45, prod: 25, stab: 15, moves: 15 };
const DEFAULT_SETTINGS = { drift_pct: 10, cv_pct: 5, n_cars: 500, reps: 5, sequencing: "aleatoire", scope: "all" };
const DEFAULT_FILTERS = { staff: "free", takt: false, theory: false };
const CRITERIA = [
  { key: "jph", label: "Débit simulé", hint: "véhicules / heure, arrêts compris" },
  { key: "prod", label: "Productivité", hint: "véh/h par opérateur" },
  { key: "stab", label: "Stabilité", hint: "part du temps en arrêt chaîne" },
  { key: "moves", label: "Peu de changements", hint: "transferts = JES à réécrire" },
];

function metric(c, key) {
  if (key === "jph") return c.sim.jph;
  if (key === "prod") return c.sim.productivity ?? 0;
  if (key === "stab") return -c.sim.stop_share;
  return -(c.moves || 0);
}

// Weighted multi-criteria score (min-max normalisation over the eligible candidates).
export function rankCandidates(cands, weights, filters, baseOps) {
  const eligible = cands.filter((c) => {
    if (!filters.takt && !c.nominal_takt) return false;
    if (!filters.theory && (c.caveats || []).some((x) => x !== "cadence modifiée")) return false;
    if (filters.staff === "constant" && c.operators > baseOps) return false;
    if (filters.staff === "plus2" && c.operators > baseOps + 2) return false;
    return true;
  });
  const wsum = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  const range = {};
  for (const k of Object.keys(weights)) {
    const vals = eligible.map((c) => metric(c, k));
    range[k] = [Math.min(...vals), Math.max(...vals)];
  }
  const scored = eligible.map((c) => {
    let s = 0;
    const parts = {};
    for (const [k, w] of Object.entries(weights)) {
      const [lo, hi] = range[k];
      const n = hi - lo > 1e-9 ? (metric(c, k) - lo) / (hi - lo) : 1;
      parts[k] = n;
      s += w * n;
    }
    return { ...c, score: (100 * s) / wsum, parts };
  });
  scored.sort((a, b) => b.score - a.score || b.sim.jph - a.sim.jph || a.operators - b.operators || a.moves - b.moves);
  scored.forEach((c, i) => (c.rank = i + 1));
  return scored;
}

function Explanation({ win, base, tdef }) {
  if (!win || !base) return null;
  const dj = win.sim.jph - base.sim.jph;
  const dops = win.operators - base.operators;
  const culprits = win.sim.culprits || [];
  return (
    <div className="stack" style={{ gap: 8, fontSize: 13.5 }}>
      <div>
        Débit simulé <b>{num(win.sim.jph, 1)} véh/h</b> ({signed(dj, 1)} par rapport à l'état actuel S0, {num(base.sim.jph, 1)} véh/h)
        {dops === 0 ? " à effectif constant" : dops > 0 ? ` avec ${dops} opérateur${dops > 1 ? "s" : ""} de plus` : ` avec ${-dops} opérateur${dops < -1 ? "s" : ""} de moins`} (
        {win.operators} opérateurs).
      </div>
      <div>
        Temps d'arrêt chaîne : {pct(base.sim.stop_share, 1)} → <b>{pct(win.sim.stop_share, 1)}</b> du temps de production ; cycles avec arrêt :{" "}
        {pct(win.sim.stop_cycles, 0)}.
      </div>
      <div>
        {win.moves ? (
          <>
            <b>{win.moves} transfert{win.moves > 1 ? "s" : ""}</b> d'opérations ({num(win.moved_time, 1)} s / véhicule moyen), tous dans l'ordre synoptique des gammes et sans
            déplacer d'opération verrouillée S/SR : autant de fiches JES à mettre à jour.
          </>
        ) : (
          "Aucun transfert d'opération : les JES actuelles restent valables."
        )}
      </div>
      <div className="muted">
        Saturation maximale {pct(win.max_saturation, 0)} de Tdef ({num(tdef, 0)} s) · {win.peak_overloaded} poste(s) avec un véhicule-type au-delà de Tdef + 15 %.
      </div>
      {culprits.length > 0 && (
        <div>
          Arrêts restants provoqués surtout par{" "}
          {culprits.slice(0, 4).map((c, i) => (
            <span key={c.short}>
              {i ? ", " : ""}
              <Link to={`/postes/${c.id}`} className="mono">
                {c.short}
              </Link>{" "}
              ({pct(c.share, 0)})
            </span>
          ))}
          .
        </div>
      )}
    </div>
  );
}

function LineResult({ code, data, weights, filters, savedIds, onSave, selectedKey, onSelect }) {
  const nav = useNavigate();
  const base = data.candidates.find((c) => c.key === data.baseline_key) || data.candidates[0];
  const ranked = useMemo(() => rankCandidates(data.candidates, weights, filters, base.operators), [data, weights, filters, base.operators]);
  const win = ranked[0];
  const all = data.candidates;
  const eligibleKeys = new Set(ranked.map((c) => c.key));
  const bestConst = [...all].filter((c) => c.operators <= base.operators && c.applicable).sort((a, b) => b.sim.jph - a.sim.jph)[0];
  const bestJph = [...all].filter((c) => c.applicable).sort((a, b) => b.sim.jph - a.sim.jph)[0];
  const bestProd = [...all].filter((c) => c.applicable).sort((a, b) => (b.sim.productivity || 0) - (a.sim.productivity || 0))[0];
  const sel = ranked.find((c) => c.key === selectedKey) || all.find((c) => c.key === selectedKey) || win;
  const idOf = (c) => c?.scenario_id || savedIds[c?.key] || null;

  const open3d = async (c) => {
    const id = idOf(c) || (await onSave(code, c));
    nav(`/simulation-3d?line=${code}&scenario=${id}`);
  };
  const openJes = async (c, stationId) => {
    const id = idOf(c) || (await onSave(code, c));
    nav(`/jes?line=${code}&scenario=${id}${stationId ? `&station=${stationId}` : ""}`);
  };

  const points = all.map((c) => ({
    key: c.key,
    x: c.operators,
    y: c.sim.jph,
    label: c.code,
    color: eligibleKeys.has(c.key) ? FAMILY[c.family]?.color || "var(--s1)" : "var(--neutral-series)",
    ring: win && c.key === win.key ? "var(--text)" : undefined,
    raw: c,
  }));

  return (
    <div className="stack">
      <div className="best-hero card">
        <div className="best-hero-head">
          <div className="row" style={{ gap: 12 }}>
            <div className="best-trophy">
              <Trophy size={20} />
            </div>
            <div>
              <div className="card-sub">Ligne {code} · meilleure solution selon vos priorités</div>
              <div className="best-title">
                <span className="mono">{win?.code}</span> — {win?.name}
              </div>
            </div>
          </div>
          <div className="row">
            <span className="best-score" title="Score multicritère (0–100)">
              {num(win?.score, 0)}
              <small>/100</small>
            </span>
            <button className="btn primary" onClick={() => open3d(win)}>
              <Boxes size={15} /> Voir en 3D
            </button>
            <button className="btn" onClick={() => openJes(win)}>
              <FileText size={15} /> JES de la solution
            </button>
            {idOf(win) ? (
              <Link className="btn" to={`/scenarios/${idOf(win)}`}>
                Détail du scénario
              </Link>
            ) : (
              <button className="btn" onClick={() => onSave(code, win)}>
                <Save size={15} /> Enregistrer
              </button>
            )}
          </div>
        </div>
        {win && (
          <div className="grid grid-5" style={{ marginTop: 14 }}>
            <StatTile label="Débit simulé" value={num(win.sim.jph, 1)} unit="véh/h" delta={win.sim.jph - base.sim.jph} deltaGoodWhen="up" foot={`± ${num(win.sim.jph_ci, 2)} (IC 95 %)`} />
            <StatTile label="Opérateurs" value={win.operators} delta={win.operators - base.operators} deltaGoodWhen="down" deltaDigits={0} foot="vs état actuel" />
            <StatTile label="Temps en arrêt chaîne" value={pct(win.sim.stop_share, 1)} delta={(win.sim.stop_share - base.sim.stop_share) * 100} deltaUnit=" pt" foot="vs état actuel" />
            <StatTile label="Productivité" value={num(win.sim.productivity, 2)} unit="véh/h/op" delta={(win.sim.productivity || 0) - (base.sim.productivity || 0)} deltaGoodWhen="up" deltaDigits={2} />
            <StatTile label="JES à mettre à jour" value={win.moves} unit="transferts" foot={`${num(win.moved_time, 1)} s déplacées`} />
          </div>
        )}
        <div className="best-explain">
          <Explanation win={win} base={base} tdef={data.tdef} />
        </div>
        <div className="row small" style={{ marginTop: 10, gap: 6 }}>
          <span className="muted">Autres repères :</span>
          {bestConst && (
            <button className="chip" onClick={() => onSelect(bestConst.key)} title={bestConst.name}>
              Meilleur débit à effectif constant : <b className="mono">{bestConst.code}</b> {num(bestConst.sim.jph, 1)} véh/h
            </button>
          )}
          {bestJph && (
            <button className="chip" onClick={() => onSelect(bestJph.key)} title={bestJph.name}>
              Débit maximal : <b className="mono">{bestJph.code}</b> {num(bestJph.sim.jph, 1)} véh/h · {bestJph.operators} op.
            </button>
          )}
          {bestProd && (
            <button className="chip" onClick={() => onSelect(bestProd.key)} title={bestProd.name}>
              Productivité maximale : <b className="mono">{bestProd.code}</b> {num(bestProd.sim.productivity, 2)} véh/h/op
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-2">
        <ChartCard
          title={`Débit simulé selon l'effectif — ${code}`}
          sub="Chaque point est une situation simulée (mêmes véhicules, mêmes aléas). Cerclée : la solution retenue. Grisée : exclue par vos filtres."
          legend={[
            ...Object.values(FAMILY).map((f) => ({ label: f.label, color: f.color })),
            { label: "Exclue par les filtres", color: "var(--neutral-series)" },
          ]}
          table={{
            columns: [
              { key: "code", label: "Code" },
              { key: "operators", label: "Opérateurs", num: true },
              { key: "jph", label: "Débit (véh/h)", num: true, render: (r) => num(r.sim.jph, 2) },
            ],
            rows: all,
          }}
        >
          <ScatterChart
            data={points}
            height={300}
            xLabel="Opérateurs"
            yLabel="Débit simulé (véh/h)"
            yFormat={(v) => num(v, 0)}
            refLines={[{ value: base.sim.jph, label: "S0 actuel", dashed: true, color: "var(--text-2)" }]}
            selectedKey={sel?.key}
            onClick={(d) => onSelect(d.key)}
            tooltip={(d) => (
              <div>
                <div className="tt-title">
                  {d.raw.code} — {d.raw.name}
                </div>
                <div className="tt-row">
                  <span>Débit</span>
                  <b>
                    {num(d.raw.sim.jph, 2)} ± {num(d.raw.sim.jph_ci, 2)} véh/h
                  </b>
                </div>
                <div className="tt-row">
                  <span>Opérateurs</span>
                  <b>{d.raw.operators}</b>
                </div>
                <div className="tt-row">
                  <span>Temps en arrêt</span>
                  <b>{pct(d.raw.sim.stop_share, 1)}</b>
                </div>
                <div className="tt-row">
                  <span>Transferts</span>
                  <b>{d.raw.moves}</b>
                </div>
              </div>
            )}
            ariaLabel={`Débit simulé en fonction de l'effectif pour la ligne ${code}`}
          />
        </ChartCard>
        <Card
          title={
            <>
              Solution examinée : <span className="mono">{sel?.code}</span>
            </>
          }
          sub={sel?.name}
          actions={
            <>
              <button className="btn sm" onClick={() => open3d(sel)}>
                <Boxes size={14} /> 3D
              </button>
              <button className="btn sm" onClick={() => openJes(sel)}>
                <FileText size={14} /> JES
              </button>
            </>
          }
        >
          {sel && (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row small" style={{ gap: 14 }}>
                <span>
                  Débit <b>{num(sel.sim.jph, 1)}</b> véh/h
                </span>
                <span>
                  <b>{sel.operators}</b> opérateurs
                </span>
                <span>
                  arrêt <b>{pct(sel.sim.stop_share, 1)}</b>
                </span>
                <span>
                  <b>{sel.moves}</b> transferts
                </span>
                {sel.rank && (
                  <span>
                    rang <b>{sel.rank}</b> / {ranked.length}
                  </span>
                )}
                {(sel.caveats || []).map((c) => (
                  <span key={c} className="badge warn">
                    {c}
                  </span>
                ))}
              </div>
              {sel.moves_list?.length ? (
                <div className="table-wrap" style={{ maxHeight: 300 }}>
                  <table className="table compact">
                    <thead>
                      <tr>
                        <th>Opération transférée</th>
                        <th>Poste</th>
                        <th className="num">Temps</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {sel.moves_list.map((m, i) => (
                        <tr key={i}>
                          <td>
                            {m.ops.map((o) => (
                              <div key={o.id} className="ellipsis" style={{ maxWidth: 330 }} title={o.label}>
                                <span className="mono small">{o.code}</span> {o.label}
                              </div>
                            ))}
                          </td>
                          <td className="mono nowrap">
                            {m.from} → <b>{m.to}</b>
                          </td>
                          <td className="num">{num(m.time, 1)} s</td>
                          <td>
                            <button className="btn sm" onClick={() => openJes(sel, m.to_id)} title="JES du poste de destination">
                              JES
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>Aucun transfert : la gamme EQUINOX actuelle est conservée.</Empty>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card title={`Classement de toutes les situations — ${code}`} sub="Cliquez sur une ligne pour l'examiner. Les situations exclues par vos filtres apparaissent en fin de liste, sans rang.">
        <DataTable
          rows={[...ranked, ...all.filter((c) => !eligibleKeys.has(c.key)).map((c) => ({ ...c, rank: null, score: null }))]}
          onRowClick={(r) => onSelect(r.key)}
          rowClass={(r) => `${r.key === sel?.key ? "selected" : ""} ${r.rank ? "" : "dim"}`}
          pageSize={0}
          maxHeight={460}
          columns={[
            { key: "rank", label: "Rang", num: true, render: (r) => r.rank ?? "—" },
            { key: "code", label: "Code", render: (r) => <span className="mono">{r.code}</span> },
            {
              key: "name",
              label: "Situation",
              render: (r) => (
                <div>
                  <div className="ellipsis" style={{ maxWidth: 320 }} title={r.name}>
                    <span className="swatch" style={{ background: FAMILY[r.family]?.color, marginRight: 6 }} />
                    {r.name}
                  </div>
                  {(r.caveats?.length > 0 || r.same_as) && (
                    <div className="small muted">
                      {(r.caveats || []).join(" · ")}
                      {r.same_as ? `${r.caveats?.length ? " · " : ""}identique à ${r.same_as.join(", ")}` : ""}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: "score",
              label: "Score",
              num: true,
              sort: (r) => r.score ?? -1,
              render: (r) =>
                r.score === null ? (
                  "—"
                ) : (
                  <span className="score-cell">
                    <i style={{ width: `${Math.max(2, r.score) * 0.7}px` }} />
                    <b>{num(r.score, 0)}</b>
                  </span>
                ),
            },
            { key: "jph", label: "Débit véh/h", num: true, sort: (r) => r.sim.jph, render: (r) => `${num(r.sim.jph, 1)} ± ${num(r.sim.jph_ci, 1)}` },
            { key: "operators", label: "Opér.", num: true },
            { key: "prod", label: "véh/h/op", num: true, sort: (r) => r.sim.productivity, render: (r) => num(r.sim.productivity, 2) },
            { key: "stop", label: "Arrêt", num: true, sort: (r) => r.sim.stop_share, render: (r) => pct(r.sim.stop_share, 1) },
            { key: "moves", label: "Transferts", num: true },
            { key: "max_saturation", label: "Sat. max", num: true, render: (r) => pct(r.max_saturation, 0) },
          ]}
        />
      </Card>
    </div>
  );
}

export default function BestSolution() {
  const { meta, version } = useApp();
  const codes = meta.lines.map((l) => l.code);
  const nav = useNavigate();
  const [settings, setSettings] = useLocalState("equiligne.best.settings", DEFAULT_SETTINGS);
  const [weights, setWeights] = useLocalState("equiligne.best.weights", DEFAULT_WEIGHTS);
  const [filters, setFilters] = useLocalState("equiligne.best.filters", DEFAULT_FILTERS);
  const [analysis, setAnalysis] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [job, setJob] = useState(null);
  const [err, setErr] = useState(null);
  const [savedIds, setSavedIds] = useState({});
  const [selected, setSelected] = useState({});

  useEffect(() => {
    let alive = true;
    Promise.all([api.latestAnalysis("optimum"), ...codes.map((c) => api.scenarios(c))])
      .then(([a, ...lists]) => {
        if (!alive) return;
        setAnalysis(a);
        // robust candidates saved earlier are recognised by their name
        const ids = {};
        if (a?.result?.lines) {
          Object.entries(a.result.lines).forEach(([code, L], i) => {
            const list = lists[codes.indexOf(code)] || [];
            L.candidates.forEach((c) => {
              if (!c.scenario_id) {
                const hit = list.find((s) => s.name === `${c.code} — ${c.name}`);
                if (hit) ids[c.key] = hit.id;
              }
            });
          });
        }
        setSavedIds(ids);
      })
      .catch(setErr)
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const run = async () => {
    setErr(null);
    try {
      const { job: id } = await api.optimum({
        lines: codes,
        drift_ratio: settings.drift_pct / 100,
        cv: settings.cv_pct / 100,
        n_cars: settings.n_cars,
        reps: settings.reps,
        sequencing: settings.sequencing,
        scenarios: settings.scope,
      });
      const result = await waitJob(id, setJob);
      setAnalysis({ result, params: result.settings, created_at: new Date().toISOString() });
      setSelected({});
    } catch (e) {
      setErr(e);
    } finally {
      setJob(null);
    }
  };

  const save = async (code, c) => {
    if (c.scenario_id) return c.scenario_id;
    if (savedIds[c.key]) return savedIds[c.key];
    const row = await api.saveScenario({
      line: code,
      params: c.params,
      name: `${c.code} — ${c.name}`,
      code: c.code,
      note: "Solution générée par la recherche de la meilleure solution (simulation stochastique).",
    });
    setSavedIds((s) => ({ ...s, [c.key]: row.id }));
    return row.id;
  };

  const res = analysis?.result;
  const winners = useMemo(() => {
    if (!res) return {};
    const out = {};
    Object.entries(res.lines).forEach(([code, L]) => {
      const base = L.candidates.find((c) => c.key === L.baseline_key) || L.candidates[0];
      out[code] = rankCandidates(L.candidates, weights, filters, base.operators)[0];
    });
    return out;
  }, [res, weights, filters]);

  const openBoth3d = async () => {
    const parts = [];
    for (const [code, w] of Object.entries(winners)) {
      if (!w) continue;
      const id = await save(code, w);
      parts.push(`${code}=${id}`);
    }
    nav(`/simulation-3d?view=ALL&${parts.join("&")}`);
  };

  const p = analysis?.params || res?.settings;
  return (
    <div>
      <PageHeader
        title="Meilleure solution d'équilibrage — HC1 & HC2"
        sub="Toutes les situations possibles (catalogue S0–S12, vos scénarios et des variantes robustes calculées ici) sont simulées avec les mêmes véhicules et les mêmes aléas, puis classées selon vos priorités. Le classement se recalcule instantanément quand vous changez les poids."
        actions={
          <>
            {res && (
              <button className="btn" onClick={openBoth3d}>
                <Boxes size={15} /> Les deux meilleures en 3D
              </button>
            )}
            <button className="btn primary" onClick={run} disabled={!!job}>
              <Play size={15} /> {res ? "Relancer la recherche" : "Lancer la recherche"}
            </button>
          </>
        }
      />
      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <Card title="Simulation" sub="Paramètres communs à toutes les situations (nombre aléatoire commun, réplications indépendantes).">
          <div className="grid grid-3" style={{ gap: 12 }}>
            <Field label="Zone de glissement D" hint="% de Tdef">
              <input className="input" type="number" min={0} max={50} step={1} value={settings.drift_pct} onChange={(e) => setSettings({ ...settings, drift_pct: Number(e.target.value) })} />
            </Field>
            <Field label="Variabilité des temps" hint="coefficient de variation %">
              <input className="input" type="number" min={0} max={40} step={1} value={settings.cv_pct} onChange={(e) => setSettings({ ...settings, cv_pct: Number(e.target.value) })} />
            </Field>
            <Field label="Véhicules simulés" hint="par réplication">
              <input className="input" type="number" min={100} max={5000} step={100} value={settings.n_cars} onChange={(e) => setSettings({ ...settings, n_cars: Number(e.target.value) })} />
            </Field>
            <Field label="Réplications" hint="intervalle de confiance">
              <input className="input" type="number" min={1} max={20} value={settings.reps} onChange={(e) => setSettings({ ...settings, reps: Number(e.target.value) })} />
            </Field>
            <Field label="Séquencement">
              <select className="select" value={settings.sequencing} onChange={(e) => setSettings({ ...settings, sequencing: e.target.value })}>
                <option value="aleatoire">Aléatoire (mix volume)</option>
                <option value="lisse">Lissé (goal chasing)</option>
              </select>
            </Field>
            <Field label="Situations évaluées">
              <select className="select" value={settings.scope} onChange={(e) => setSettings({ ...settings, scope: e.target.value })}>
                <option value="all">Catalogue + vos scénarios</option>
                <option value="catalogue">Catalogue seulement</option>
              </select>
            </Field>
          </div>
          {job && (
            <div style={{ marginTop: 12 }}>
              <JobProgress job={job} />
            </div>
          )}
          <ErrorBox error={err} />
        </Card>
        <Card
          title="Vos priorités"
          sub="Poids de chaque critère dans le score (0–100)."
          actions={
            <button
              className="btn sm ghost"
              onClick={() => {
                setWeights(DEFAULT_WEIGHTS);
                setFilters(DEFAULT_FILTERS);
              }}
            >
              Par défaut
            </button>
          }
        >
          <div className="stack" style={{ gap: 10 }}>
            {CRITERIA.map((c) => (
              <div key={c.key} className="weight-row">
                <span>
                  {c.label}
                  <small>{c.hint}</small>
                </span>
                <input type="range" min={0} max={100} step={5} value={weights[c.key]} onChange={(e) => setWeights({ ...weights, [c.key]: Number(e.target.value) })} aria-label={c.label} />
                <b className="num">{weights[c.key]}</b>
              </div>
            ))}
            <div className="row" style={{ gap: 14 }}>
              <span className="field-label">Effectif</span>
              <Segmented
                value={filters.staff}
                onChange={(v) => setFilters({ ...filters, staff: v })}
                options={[
                  { value: "constant", label: "Constant" },
                  { value: "plus2", label: "+2 max" },
                  { value: "free", label: "Libre" },
                ]}
              />
              <label className="check">
                <input type="checkbox" checked={filters.takt} onChange={(e) => setFilters({ ...filters, takt: e.target.checked })} />
                Inclure les changements de cadence (S8, S9)
              </label>
              <label className="check">
                <input type="checkbox" checked={filters.theory} onChange={(e) => setFilters({ ...filters, theory: e.target.checked })} />
                Inclure les bornes théoriques (S11, S12)
              </label>
            </div>
          </div>
        </Card>
      </div>

      {!loaded ? (
        <Loading />
      ) : !res ? (
        <Card>
          <Empty>
            Aucune recherche n'a encore été lancée. Cliquez sur <b>Lancer la recherche</b> : une vingtaine de situations par ligne sont simulées (environ 15 secondes).
          </Empty>
        </Card>
      ) : (
        <div className="stack" style={{ gap: 26 }}>
          <Callout>
            Recherche du {date(analysis.created_at)} · D = {num((p?.drift_ratio || 0) * 100, 0)} % de Tdef · variabilité {num((p?.cv || 0) * 100, 0)} % · {p?.n_cars} véhicules ×{" "}
            {p?.reps} réplications · séquencement {p?.sequencing === "lisse" ? "lissé" : "aléatoire"}. Les variantes robustes plafonnent la charge de chaque véhicule-type à Tdef + D, critère qui
            pilote les arrêts de chaîne.
          </Callout>
          {Object.entries(res.lines).map(([code, L]) => (
            <section key={code}>
              <h2 className="section-title">Ligne {code}</h2>
              <LineResult
                code={code}
                data={L}
                weights={weights}
                filters={filters}
                savedIds={savedIds}
                onSave={save}
                selectedKey={selected[code]}
                onSelect={(k) => setSelected((s) => ({ ...s, [code]: k }))}
              />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
