import { ArrowLeft, ChevronLeft, ChevronRight, Gauge, Lock, Timer, TrendingUp, Unlock, Users, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import ChartCard from "../components/charts/ChartCard";
import ColumnChart from "../components/charts/ColumnChart";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, KindBadge, Loading, PageHeader, Segmented, SrBadge, StatTile, StatusBadge } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { num, pct, signed } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { groupColor, SIDES, satStatus } from "../lib/palette";

const EQUIPMENT_LABELS = {
  kit: "Chariot kit",
  servante: "Servante",
  servant_fixe: "Servante fixe",
  servant_vea: "Servante VEA",
  servant_mobile: "Servante mobile",
  pqg: "Poste qualité (PQG)",
};

export default function StationDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { meta, version, refresh } = useApp();
  const [opFilter, setOpFilter] = useState("active");
  const [busy, setBusy] = useState(null);
  const [lockError, setLockError] = useState(null);
  const { data, error } = useFetch(
    () => api.station(id).then(async (st) => ({ st, list: await api.stations(st.line) })),
    [id, version],
  );

  const opsById = useMemo(() => (data ? Object.fromEntries(data.st.operations.map((o) => [o.id, o])) : {}), [data]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { st, list } = data;
  const h = st.header;
  const r = st.result || {};
  const k = r.k > 0 ? r.k : 1;
  const groups = st.groups || [];
  const byShort = Object.fromEntries(list.map((s) => [s.short, s]));
  const prev = st.neighbours.prev && byShort[st.neighbours.prev];
  const next = st.neighbours.next && byShort[st.neighbours.next];

  const vtData = st.vts.map((v) => {
    const load = v.load ?? v.charge_calc ?? v.charge;
    return {
      key: String(v.idx),
      label: v.label,
      segments: [{ key: "load", value: load / k, color: v.group ? groupColor(v.group, groups) : "var(--neutral-series)", label: v.group || "—" }],
      status: r.in_perimeter ? satStatus(load / k / h.tdef) : "off",
      raw: v,
    };
  });
  const vtGroups = groups.filter((g) => st.vts.some((v) => v.group === g.code));

  const toggleLock = async (op) => {
    setBusy(op.id);
    setLockError(null);
    try {
      await api.lockOperation(op.id, !op.user_lock);
      refresh();
    } catch (e) {
      setLockError(e);
    } finally {
      setBusy(null);
    }
  };

  const ops = st.operations.filter((o) => (opFilter === "active" ? o.active : opFilter === "movable" ? o.units.length > 0 : true));

  return (
    <div>
      <div className="row between mb-12">
        <Link to="/postes" className="btn ghost sm">
          <ArrowLeft size={14} /> Tous les postes
        </Link>
        <div className="row">
          <button className="btn sm" disabled={!prev} onClick={() => prev && nav(`/postes/${prev.id}`)} title="Poste précédent sur le même côté">
            <ChevronLeft size={14} /> {st.neighbours.prev || "—"}
          </button>
          <button className="btn sm" disabled={!next} onClick={() => next && nav(`/postes/${next.id}`)} title="Poste suivant sur le même côté">
            {st.neighbours.next || "—"} <ChevronRight size={14} />
          </button>
        </div>
      </div>
      <PageHeader
        title={
          <span className="row" style={{ gap: 10 }}>
            <span className="mono" style={{ fontSize: 22 }}>
              {h.code}
            </span>
            <StatusBadge status={r.status} />
            {h.criticite && <span className="badge outline">{h.criticite}</span>}
          </span>
        }
        sub={`${h.label} — ligne ${st.line}, zone ${h.zone}, pas ${h.pitch}, côté ${SIDES[h.side] || h.side} · ${h.type || "poste"} · hauteur H${num(h.hauteur, 0)} · export ${h.source_file}`}
      />

      <div className="grid grid-6">
        <StatTile icon={Timer} label="TTM EQUINOX" value={num(h.ttm, 1)} unit="s" foot={<span>recalculé {num(r.ttm, 2)} s</span>} />
        <StatTile icon={Gauge} label="Saturation" value={r.saturation === null || r.saturation === undefined ? "—" : pct(r.saturation)} foot={<span>Tdef {num(h.tdef, 0)} s</span>} />
        <StatTile icon={Zap} label="Pic VT / opérateur" value={num((r.peak || 0) / k, 1)} unit="s" foot={<span>{st.vts.length} véhicules types</span>} />
        <StatTile icon={Users} label="Effectif" value={h.effectif} foot={<span>{h.nb_pas || 1} pas · {h.type || "—"}</span>} />
        <StatTile icon={TrendingUp} label="Dispo. globale" value={num(h.dispo_glob, 1)} unit="s" foot={<span>réelle {num(h.dispo_reelle, 1)} s</span>} />
        <StatTile label="% OC / activité" value={pct(h.pct_oc, 0)} foot={<span>activité {pct(h.pct_activite, 0)}</span>} />
      </div>

      {(h.warnings || []).length > 0 && (
        <div className="mt-16">
          <Callout kind="warn">{h.warnings.join(" · ")}</Callout>
        </div>
      )}

      <div className="grid grid-3 mt-16">
        <ChartCard
          className="span-2"
          title="Charge par véhicule type (VT)"
          sub="Charge de chaque VT pour un opérateur. Un VT au-dessus de Tdef provoque un glissement dans le pas suivant."
          legend={[
            ...vtGroups.map((g) => ({ label: g.label, color: groupColor(g.code, groups) })),
            { label: "Tdef", type: "line", color: "var(--critical)" },
            { label: "TTM (moyenne pondérée)", type: "dash", color: "var(--text-2)" },
          ]}
          table={{
            columns: [
              { key: "label", label: "VT" },
              { key: "group", label: "Groupe" },
              { key: "families", label: "Familles", render: (v) => (v.families || []).join(", ") },
              { key: "charge", label: "Charge EQUINOX (s)", num: true, render: (v) => num(v.charge, 1) },
              { key: "load", label: "Charge recalculée (s)", num: true, render: (v) => num(v.load, 2) },
              { key: "volume", label: "Volume", num: true, render: (v) => num(v.volume, 0) },
              { key: "pct", label: "%", num: true, render: (v) => pct(v.pct) },
            ],
            rows: st.vts,
          }}
        >
          <ColumnChart
            data={vtData}
            height={280}
            yLabel="Charge par opérateur (s)"
            refLines={[
              { value: h.tdef, label: `Tdef ${num(h.tdef, 0)} s`, color: "var(--critical)" },
              { value: (r.ttm || 0) / k, label: `TTM ${num((r.ttm || 0) / k, 1)}`, dashed: true, color: "var(--text-2)" },
            ]}
            tooltip={(d) => {
              const v = d.raw;
              return (
                <div>
                  <div className="tt-title">
                    {v.label} · {v.group || "groupe inconnu"}
                  </div>
                  <div className="tt-row">
                    <span>Charge EQUINOX</span>
                    <b className="num">{num(v.charge, 1)} s</b>
                  </div>
                  <div className="tt-row">
                    <span>Charge recalculée</span>
                    <b className="num">{num(v.load, 2)} s</b>
                  </div>
                  <div className="tt-row">
                    <span>Volume / part</span>
                    <b className="num">
                      {num(v.volume, 0)} · {pct(v.pct)}
                    </b>
                  </div>
                  <div className="tt-row">
                    <span>Familles</span>
                    <b>{(v.families || []).join(", ") || "—"}</b>
                  </div>
                  {v.energy && (
                    <div className="tt-row">
                      <span>Motorisation</span>
                      <b>{meta?.values?.[v.energy] || v.energy}</b>
                    </div>
                  )}
                  {v.drive && (
                    <div className="tt-row">
                      <span>Direction</span>
                      <b>{meta?.values?.[v.drive] || v.drive}</b>
                    </div>
                  )}
                </div>
              );
            }}
          />
        </ChartCard>
        <Card title="Fiche EQUINOX" sub="En-tête de l'analyse de poste">
          <dl className="kv">
            <dt>Code / libellé brut</dt>
            <dd className="small">{h.label_raw}</dd>
            <dt>Volume poste / total</dt>
            <dd>
              {num(h.volume, 0)} / {num(h.volume_total, 0)}
            </dd>
            <dt>Coeff. d'équilibrage</dt>
            <dd>{num(h.coeff_equil, 3)}</dd>
            <dt>Ratio Tpur / TC</dt>
            <dd>{num(h.ratio_tpur_tc, 2)}</dd>
            <dt>Stabilité</dt>
            <dd>{h.stabilite || "—"}</dd>
            <dt>Cotation Cr</dt>
            <dd>{num(h.cr, 1)}</dd>
            <dt>Poids ergonomique</dt>
            <dd>{h.poids_ergo || "—"}</dd>
            <dt>Écart de calibration</dt>
            <dd>{h.calib_residual === null || h.calib_residual === undefined ? "—" : `${num(h.calib_residual, 2)} s`}</dd>
            <dt>Équipements</dt>
            <dd className="small">
              {(h.equipment || []).length ? h.equipment.map((e) => `${EQUIPMENT_LABELS[e.type] || e.type} (${SIDES[e.side] || e.side})`).join(" · ") : "—"}
            </dd>
            <dt>Exporté le</dt>
            <dd className="small">{h.exported_at || "—"}</dd>
          </dl>
          {Object.keys(r.groups || {}).length > 0 && (
            <>
              <div className="card-title mt-16" style={{ fontSize: 13 }}>
                Charge moyenne par groupe produit
              </div>
              <dl className="kv mt-8">
                {groups.map((g) => (
                  <FragmentRow key={g.code} label={g.label} color={groupColor(g.code, groups)} value={`${num(r.groups?.[g.code], 2)} s`} />
                ))}
              </dl>
            </>
          )}
        </Card>
      </div>

      <Card
        className="mt-16"
        title="Gamme du poste — ordre synoptique"
        sub="Opérations dans l'ordre des rangs EQUINOX. Les unités d'affectation (opération + OC qui la précèdent) sont les blocs que l'optimiseur peut déplacer. Les opérations S et SR sont verrouillées par défaut ; vous pouvez verrouiller d'autres opérations."
        actions={
          <Segmented
            value={opFilter}
            onChange={setOpFilter}
            options={[
              { value: "active", label: "Actives" },
              { value: "movable", label: "Déplaçables" },
              { value: "all", label: "Toutes" },
            ]}
          />
        }
      >
        {lockError && <ErrorBox error={lockError} />}
        <DataTable
          rows={ops}
          searchKeys={["code", "label", "condition_logic"]}
          rowClass={(o) => (o.active ? "" : "dim")}
          columns={[
            { key: "rank", label: "Rang", num: true, render: (o) => (o.rank === null ? <span className="muted">{o.rank_raw || "—"}</span> : o.rank), sort: (o) => o.rank ?? 1e6 + o.seq },
            { key: "code", label: "Code", render: (o) => <span className="mono">{o.code}</span> },
            { key: "kind", label: "Type", render: (o) => <KindBadge kind={o.kind} subkind={o.subkind} /> },
            { key: "sr", label: "S/R", render: (o) => <SrBadge sr={o.sr} /> },
            { key: "label", label: "Libellé", render: (o) => <span className="small">{o.label}</span> },
            {
              key: "time",
              label: "Temps",
              num: true,
              title: "Temps calibré (temps arrondi EQUINOX entre parenthèses)",
              render: (o) => (
                <span title={`EQUINOX ${num(o.time_raw, 0)} s`}>
                  {num(o.time, 2)}
                  {o.time_raw !== null && Math.abs(o.time - o.time_raw) > 0.005 && <span className="muted tiny"> ({num(o.time_raw, 0)})</span>}
                </span>
              ),
            },
            { key: "freq", label: "Fréq.", num: true, title: "Part du volume concernée", render: (o) => pct(o.freq, 0) },
            {
              key: "condition_logic",
              label: "Condition de diversité",
              render: (o) => (
                <span className="mono tiny" title={o.condition || ""}>
                  {o.condition_logic || "—"}
                </span>
              ),
            },
            {
              key: "units",
              label: "Unité",
              nosort: true,
              render: (o) => <span className="mono tiny">{o.units.map((u) => u.split(":")[0]).join(" · ") || ""}</span>,
            },
            {
              key: "user_lock",
              label: "Verrou",
              nosort: true,
              render: (o) => {
                const srLock = st.units.filter((u) => u.ops.includes(o.id) && u.lock && u.lock !== "verrou utilisateur").map((u) => u.lock);
                return o.auto_lock ? (
                  <span className="badge over" title="Verrouillée automatiquement (opération S/SR)">
                    <Lock size={11} /> {o.sr}
                  </span>
                ) : o.units.length && srLock.length === o.units.length ? (
                  <span className="badge over" title={`Déplacée avec une unité verrouillée (${srLock[0]})`}>
                    <Lock size={11} /> avec unité {srLock[0].replace("opération ", "")}
                  </span>
                ) : o.units.length ? (
                  <button className={`btn sm ${o.user_lock ? "primary" : ""}`} disabled={busy === o.id} onClick={() => toggleLock(o)} title="Interdire / autoriser le déplacement">
                    {o.user_lock ? <Lock size={12} /> : <Unlock size={12} />}
                    {o.user_lock ? "Verrouillée" : "Libre"}
                  </button>
                ) : (
                  <span className="muted tiny">fixe</span>
                );
              },
            },
          ]}
        />
      </Card>

      <Card className="mt-16" title="Unités d'affectation du poste" sub="Blocs déplaçables vers les postes voisins du même côté, dans le respect de l'ordre synoptique par groupe produit">
        <DataTable
          rows={st.units}
          columns={[
            { key: "order", label: "Ordre", num: true },
            { key: "group", label: "Groupe", render: (u) => <span className="row" style={{ gap: 6 }}><i className="swatch" style={{ background: groupColor(u.group, groups) }} />{u.group}</span> },
            { key: "lane", label: "Côté", render: (u) => SIDES[u.lane] || u.lane },
            {
              key: "ops",
              label: "Opérations",
              nosort: true,
              render: (u) => (
                <span className="small">
                  {u.ops
                    .map((oid) => opsById[oid])
                    .filter(Boolean)
                    .map((o) => o.code)
                    .join(" + ")}
                </span>
              ),
            },
            { key: "time", label: "Temps unitaire", num: true, render: (u) => `${num(u.time, 2)} s` },
            { key: "mix", label: "Contribution TTM", num: true, render: (u) => `${num(u.mix, 2)} s` },
            { key: "lock", label: "Verrou", render: (u) => (u.lock ? <span className="badge over"><Lock size={11} /> {u.lock}</span> : <span className="badge ok">déplaçable</span>) },
          ]}
        />
        {Math.abs(r.delta || 0) > 0.01 && <div className="small muted mt-8">Écart par rapport à l'état de référence : {signed(r.delta, 2, " s")}</div>}
      </Card>
    </div>
  );
}

function FragmentRow({ label, color, value }) {
  return (
    <>
      <dt className="row" style={{ gap: 6 }}>
        <i className="swatch" style={{ background: color }} />
        {label}
      </dt>
      <dd>{value}</dd>
    </>
  );
}
