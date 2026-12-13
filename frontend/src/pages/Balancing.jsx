import { Play, RotateCcw, Save } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import ResultView from "../components/ResultView";
import { Callout, Card, ErrorBox, Field, Loading, PageHeader, Segmented, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { useFetch, useLocalState } from "../lib/hooks";

const LOCKS = [
  { code: "S", label: "Sécurité (S)" },
  { code: "SR", label: "Sécurité + réglementaire (SR)" },
  { code: "R", label: "Réglementaire (R)" },
  { code: "C", label: "Critique (C)" },
];

export default function Balancing() {
  const { meta, line, version } = useApp();
  const nav = useNavigate();
  const defaults = meta.default_params;
  const [params, setParams] = useLocalState("equiligne.params", defaults);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const { data: detail } = useFetch(() => api.line(line), [line, version]);

  const p = { ...defaults, ...params };
  const set = (key, value) => setParams({ ...p, [key]: value });
  const toggleLock = (code) => set("lock_flags", p.lock_flags.includes(code) ? p.lock_flags.filter((c) => c !== code) : [...p.lock_flags, code]);

  const run = async () => {
    setRunning(true);
    setErr(null);
    try {
      const res = await api.balance(line, p);
      setResult(res);
      setName(`${res.objective.label} — ${line}`);
    } catch (e) {
      setErr(e);
    } finally {
      setRunning(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const sc = await api.saveScenario({ line, params: result.params, result, name });
      nav(`/scenarios/${sc.id}`);
    } catch (e) {
      setErr(e);
    } finally {
      setSaving(false);
    }
  };

  const objective = meta.objectives.find((o) => o.code === p.objective);
  const stale = result && result.line !== line;

  return (
    <div>
      <PageHeader
        title={`Optimiseur d'équilibrage — ${line}`}
        sub="Choisissez un objectif et des contraintes : chaque sous-problème (côté × groupe produit) est résolu de façon exacte par programmation dynamique en conservant l'ordre synoptique des gammes."
      />
      <div className="split">
        <div className="stack">
          <Card title="1. Objectif">
            <div className="obj-grid" style={{ gridTemplateColumns: "1fr" }}>
              {meta.objectives.map((o) => (
                <div key={o.code} className={`obj-card ${p.objective === o.code ? "on" : ""}`} onClick={() => set("objective", o.code)} role="button" tabIndex={0}>
                  <h4>
                    <input type="radio" readOnly checked={p.objective === o.code} style={{ accentColor: "var(--accent)" }} />
                    {o.label}
                  </h4>
                  <p>{o.description}</p>
                </div>
              ))}
            </div>
          </Card>
          <Card title="2. Contraintes et paramètres">
            <div className="stack" style={{ gap: 12 }}>
              <div className="grid grid-2" style={{ gap: 10 }}>
                <Field label="Cible de charge (% Tdef)" hint="100 % = Tdef">
                  <input className="input" type="number" min={70} max={120} step={1} value={Math.round(p.target * 100)} onChange={(e) => set("target", Number(e.target.value) / 100)} />
                </Field>
                <Field label="Tdef (s)" hint={`vide = ${detail?.tdef ?? 56} s (EQUINOX)`}>
                  <input className="input" type="number" min={20} max={200} step={0.5} value={p.tdef ?? ""} placeholder={String(detail?.tdef ?? 56)} onChange={(e) => set("tdef", e.target.value === "" ? null : Number(e.target.value))} />
                </Field>
              </div>
              <Field label="Critère de charge">
                <Segmented
                  value={p.criterion}
                  onChange={(v) => set("criterion", v)}
                  options={[
                    { value: "mixte", label: "TTM mixte (EQUINOX)" },
                    { value: "famille", label: "Par groupe produit" },
                  ]}
                />
              </Field>
              <Field label={`Fenêtre synoptique : ±${p.window} pas`} hint="Distance maximale de transfert d'une opération (même côté)">
                <input type="range" min={0} max={8} step={1} value={p.window} onChange={(e) => set("window", Number(e.target.value))} />
              </Field>
              <Field label="Opérations verrouillées à leur poste">
                <div className="stack" style={{ gap: 6 }}>
                  {LOCKS.map((l) => (
                    <label key={l.code} className="check">
                      <input type="checkbox" checked={p.lock_flags.includes(l.code)} onChange={() => toggleLock(l.code)} />
                      {l.label}
                    </label>
                  ))}
                  <label className="check">
                    <input type="checkbox" checked={p.respect_user_locks} onChange={(e) => set("respect_user_locks", e.target.checked)} />
                    Verrous posés dans les fiches postes
                  </label>
                </div>
              </Field>
              <div className="grid grid-2" style={{ gap: 10 }}>
                <Field label="Tolérance pic VT (%)" hint="vide = pas de contrôle">
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    value={p.peak_tol === null || p.peak_tol === undefined ? "" : Math.round(p.peak_tol * 100)}
                    onChange={(e) => set("peak_tol", e.target.value === "" ? null : Number(e.target.value) / 100)}
                  />
                </Field>
                <Field label="Pénalité de transfert (s)" hint="Marche supplémentaire">
                  <input className="input" type="number" min={0} max={10} step={0.1} value={p.penalty} onChange={(e) => set("penalty", Number(e.target.value))} />
                </Field>
              </div>
              <Field label="Poids des pics VT">
                <Segmented
                  value={p.peak_weight}
                  onChange={(v) => set("peak_weight", v)}
                  options={[
                    { value: "off", label: "Ignoré" },
                    { value: "faible", label: "Faible" },
                    { value: "forte", label: "Fort" },
                  ]}
                />
              </Field>
              <label className="check">
                <input type="checkbox" checked={p.neutralize_libre} onChange={(e) => set("neutralize_libre", e.target.checked)} />
                Neutraliser les temps « LIBRE » réservés
              </label>
              <label className="check">
                <input type="checkbox" checked={p.same_zone} onChange={(e) => set("same_zone", e.target.checked)} />
                Transferts limités à la même zone (A…F)
              </label>
              {(p.objective === "reinforce" || p.objective === "staff") && (
                <div className="grid grid-2" style={{ gap: 10 }}>
                  {p.objective === "reinforce" && (
                    <Field label="Renforts à placer">
                      <input className="input" type="number" min={0} max={12} value={p.extra_operators} onChange={(e) => set("extra_operators", Number(e.target.value))} />
                    </Field>
                  )}
                  <Field label="Opérateurs max par poste">
                    <input className="input" type="number" min={1} max={4} value={p.kmax} onChange={(e) => set("kmax", Number(e.target.value))} />
                  </Field>
                </div>
              )}
              <Field label="Itérations entre groupes produit">
                <input className="input" type="number" min={1} max={10} value={p.max_iter} onChange={(e) => set("max_iter", Number(e.target.value))} />
              </Field>
              <div className="row">
                <button className="btn primary" onClick={run} disabled={running}>
                  {running ? <Spinner /> : <Play size={15} />} Calculer
                </button>
                <button className="btn" onClick={() => setParams(defaults)} title="Revenir aux paramètres par défaut">
                  <RotateCcw size={15} /> Défaut
                </button>
              </div>
            </div>
          </Card>
        </div>

        <div className="stack" style={{ minWidth: 0 }}>
          {err && <ErrorBox error={err} />}
          {!result && !running && (
            <Card>
              <div className="empty">
                <p style={{ marginTop: 0 }}>
                  <b>{objective?.label}</b> — {objective?.description}
                </p>
                Réglez les contraintes puis lancez le calcul. Le résultat affiche les indicateurs comparés à l'état actuel, le Yamazumi, le plan de ligne
                et la liste des transferts d'opérations.
              </div>
            </Card>
          )}
          {running && !result && <Loading label="Optimisation en cours…" />}
          {result && detail && (
            <>
              {stale && <Callout kind="warn">Ce résultat concerne la ligne {result.line}. Relancez le calcul pour {line}.</Callout>}
              <Card>
                <div className="row">
                  <Field label="Nom du scénario" style={{ flex: 1, minWidth: 260 }}>
                    <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <button className="btn primary" style={{ alignSelf: "flex-end" }} onClick={save} disabled={saving || stale}>
                    {saving ? <Spinner /> : <Save size={15} />} Enregistrer la situation
                  </button>
                </div>
              </Card>
              <div style={{ opacity: running ? 0.55 : 1, transition: "opacity .2s" }}>
                <ResultView result={result} groups={detail.groups} title="Résultat de l'optimisation" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
