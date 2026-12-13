import { Activity, ArrowLeft, ArrowRight, Boxes, Check, Lock, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import ResultView from "../components/ResultView";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, Field, Loading, PageHeader, Segmented, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { date, num, pct } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { groupColor } from "../lib/palette";
import { kindLabel } from "./Scenarios";

export default function ScenarioDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { meta, setLine, line } = useApp();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState(null);
  const { data, error, setData } = useFetch(() => api.scenario(id), [id]);
  const syn = useFetch(() => (data ? api.synoptique(data.line) : Promise.resolve(null)), [data?.line]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const sc = data;
  const res = sc.result;
  const groups = res.groups || [];
  const pr = sc.params || {};

  const startEdit = () => {
    setName(sc.name);
    setNote(sc.note || "");
    setEditing(true);
  };
  const saveEdit = async () => {
    try {
      const row = await api.updateScenario(sc.id, { name, note });
      setData({ ...sc, ...row });
      setEditing(false);
    } catch (e) {
      setErr(e);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Supprimer la situation « ${sc.name} » ?`)) return;
    try {
      await api.deleteScenario(sc.id);
      nav("/scenarios");
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <div>
      <div className="row between mb-12">
        <Link to="/scenarios" className="btn ghost sm">
          <ArrowLeft size={14} /> Toutes les situations
        </Link>
        {sc.line !== line && (
          <button className="btn sm" onClick={() => setLine(sc.line)}>
            Basculer l'application sur {sc.line}
          </button>
        )}
      </div>
      <PageHeader
        title={
          <span className="row" style={{ gap: 10 }}>
            <span className="badge info" style={{ fontSize: 13, height: 26 }}>
              {sc.code}
            </span>
            {sc.name}
          </span>
        }
        sub={`${sc.line} · ${kindLabel(meta, sc.kind)} · ${sc.origin === "auto" ? "catalogue standard" : sc.origin === "manual" ? "ajustement manuel" : "situation enregistrée"} · ${date(sc.created_at)}${sc.note ? ` — ${sc.note}` : ""}`}
        actions={
          <>
            <Link className="btn" to={`/simulation?line=${sc.line}&scenario=${sc.id}`}>
              <Activity size={15} /> Simulation stochastique
            </Link>
            <Link className="btn primary" to={`/simulation-3d?line=${sc.line}&scenario=${sc.id}`}>
              <Boxes size={15} /> Voir en 3D
            </Link>
            <button className="btn" onClick={startEdit} title="Renommer / annoter">
              <Pencil size={15} />
            </button>
            <button className="btn danger" onClick={remove} title="Supprimer">
              <Trash2 size={15} />
            </button>
          </>
        }
      />
      {err && <ErrorBox error={err} />}
      {editing && (
        <Card className="mb-12">
          <div className="row" style={{ alignItems: "flex-end" }}>
            <Field label="Nom" style={{ flex: 1, minWidth: 240 }}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Note" style={{ flex: 2, minWidth: 260 }}>
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <button className="btn primary" onClick={saveEdit}>
              <Check size={15} /> Enregistrer
            </button>
            <button className="btn" onClick={() => setEditing(false)}>
              Annuler
            </button>
          </div>
        </Card>
      )}
      <Card className="mb-12" title="Paramètres de calcul">
        <div className="row small" style={{ gap: "6px 18px" }}>
          <span>
            Objectif <b>{kindLabel(meta, sc.kind)}</b>
          </span>
          <span>
            Cible <b>{pct(pr.target ?? 1, 0)}</b>
          </span>
          <span>
            Tdef <b>{num(res.tdef, 1)} s</b>
          </span>
          <span>
            Critère <b>{pr.criterion === "famille" ? "par groupe" : "TTM mixte"}</b>
          </span>
          <span>
            Fenêtre <b>±{pr.window ?? 2} pas</b>
          </span>
          <span>
            Verrous <b>{(pr.lock_flags || []).join(", ") || "aucun"}</b>
          </span>
          <span>
            Tolérance pic <b>{pr.peak_tol === null || pr.peak_tol === undefined ? "—" : pct(pr.peak_tol, 0)}</b>
          </span>
          {pr.neutralize_libre && <span className="badge">LIBRE neutralisés</span>}
          {pr.same_zone && <span className="badge">même zone</span>}
          {pr.penalty > 0 && (
            <span>
              Pénalité <b>{num(pr.penalty, 1)} s</b>
            </span>
          )}
        </div>
      </Card>
      <ResultView
        result={res}
        groups={groups}
        title="Situation détaillée"
        extraTabs={[
          {
            value: "manual",
            label: "Ajustement manuel",
            render: () =>
              syn.data ? (
                <ManualEditor
                  sc={sc}
                  syn={syn.data}
                  groups={groups}
                  onResult={(row) => {
                    if (row.id !== sc.id) nav(`/scenarios/${row.id}`);
                    else setData(row);
                  }}
                />
              ) : (
                <Loading />
              ),
          },
        ]}
      />
    </div>
  );
}

// Manual transfer of assignable units, guided by the synoptic order.
function ManualEditor({ sc, syn, groups, onResult }) {
  const lanes = syn.lanes.filter((l) => Object.values(l.groups).some((g) => g.length));
  const [side, setSide] = useState(lanes[0]?.side);
  const [group, setGroup] = useState(groups[0]?.code);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const res = sc.result;

  const lane = lanes.find((l) => l.side === side) || lanes[0];
  const rows = useMemo(() => {
    if (!lane) return [];
    const pos = Object.fromEntries(lane.stations.map((s, i) => [s.id, i]));
    const byId = Object.fromEntries(lane.stations.map((s) => [s.id, s]));
    const seq = lane.groups[group] || [];
    const cur = seq.map((u) => Number(res.assignment?.[u.key] ?? u.station_id));
    return seq.map((u, i) => {
      const lo = i > 0 ? pos[cur[i - 1]] : 0;
      const hi = i < seq.length - 1 ? pos[cur[i + 1]] : lane.stations.length - 1;
      const targets = u.lock
        ? []
        : lane.stations.filter((s, j) => j >= lo && j <= hi && s.id !== cur[i] && (res.k?.[String(s.id)] ?? 0) >= 1);
      return { ...u, current: byId[cur[i]]?.short || "?", moved: cur[i] !== u.station_id, targets };
    });
  }, [lane, group, res]);

  const move = async (u, target) => {
    setBusy(u.key);
    setErr(null);
    try {
      const row = await api.moveUnits(sc.id, [u.key], target.id);
      onResult(row);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };

  const loads = Object.fromEntries((res.stations || []).map((s) => [s.short, s]));
  return (
    <div className="stack">
      <Callout>
        Seules les destinations qui respectent l'ordre synoptique (entre le poste de l'unité précédente et celui de l'unité suivante du même côté et du
        même groupe) sont proposées. {sc.origin === "manual" ? "Les modifications sont appliquées à cette situation." : "Le premier transfert crée une copie « ajustée » de la situation."}
      </Callout>
      <div className="row">
        <Segmented value={lane?.side} onChange={setSide} options={lanes.map((l) => ({ value: l.side, label: l.label }))} />
        <Segmented value={group} onChange={setGroup} options={groups.map((g) => ({ value: g.code, label: g.code }))} />
      </div>
      {err && <ErrorBox error={err} />}
      <DataTable
        rows={rows}
        pageSize={25}
        searchKeys={["station", "current", (u) => u.ops.map((o) => `${o.code} ${o.label}`).join(" ")]}
        rowClass={(u) => (u.moved ? "selected" : "")}
        columns={[
          { key: "order", label: "Ordre", num: true, render: (u) => u.order + 1 },
          {
            key: "ops",
            label: "Opérations de l'unité",
            nosort: true,
            render: (u) => (
              <div className="stack" style={{ gap: 2 }}>
                {u.ops.map((o) => (
                  <span key={o.id} className="small">
                    <span className="mono">{o.code}</span> {o.label}
                  </span>
                ))}
              </div>
            ),
          },
          { key: "mix", label: "TTM", num: true, render: (u) => `${num(u.mix, 2)} s` },
          { key: "station", label: "Origine", render: (u) => <span className="mono">{u.station}</span> },
          {
            key: "current",
            label: "Poste actuel",
            render: (u) => (
              <span className="mono" style={{ fontWeight: 700 }}>
                {u.current}
                <span className="tiny muted" style={{ marginLeft: 6, fontFamily: "var(--font)" }}>
                  {loads[u.current] ? `${num(loads[u.current].ttm / Math.max(1, loads[u.current].k), 1)} s` : ""}
                </span>
              </span>
            ),
          },
          {
            key: "targets",
            label: "Déplacer vers",
            nosort: true,
            render: (u) =>
              u.lock ? (
                <span className="badge over">
                  <Lock size={11} /> {u.lock}
                </span>
              ) : u.targets.length === 0 ? (
                <span className="muted tiny">bloquée par l'ordre</span>
              ) : (
                <div className="row" style={{ gap: 4 }}>
                  {u.targets.map((t) => {
                    const l = loads[t.short];
                    const after = l ? (l.ttm + u.mix) / Math.max(1, l.k) : null;
                    const over = after !== null && after > res.tdef;
                    return (
                      <button
                        key={t.id}
                        className="btn sm"
                        disabled={busy === u.key}
                        onClick={() => move(u, t)}
                        title={after !== null ? `${t.short} passerait à ${num(after, 1)} s` : t.short}
                        style={over ? { borderColor: "var(--critical)" } : undefined}
                      >
                        {busy === u.key ? <Spinner /> : <ArrowRight size={12} />}
                        <span className="mono">{t.short}</span>
                        {after !== null && <span className="tiny muted">{num(after, 0)} s</span>}
                      </button>
                    );
                  })}
                </div>
              ),
          },
        ]}
      />
      <div className="tiny muted">
        Ligne surlignée : unité déjà transférée dans cette situation. Bordure rouge : la destination dépasserait Tdef ({num(res.tdef, 0)} s).{" "}
        <i className="swatch" style={{ background: groupColor(group, groups), marginLeft: 6 }} /> groupe {group}
      </div>
    </div>
  );
}
