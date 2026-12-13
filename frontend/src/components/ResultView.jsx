import { AlertOctagon, ArrowRight, Gauge, Move, Timer, TrendingUp, Users, Zap } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { num, pct, signed } from "../lib/format";
import { groupColor, SIDES } from "../lib/palette";
import ChartCard from "./charts/ChartCard";
import Yamazumi, { yamazumiLegend, yamazumiTable } from "./charts/Yamazumi";
import DataTable from "./DataTable";
import LayoutGrid from "./LayoutGrid";
import { Callout, Card, Segmented, SrBadge, StatTile, StatusBadge, Tabs } from "./ui";

// KPI tiles of a balancing result compared with the reference state.
export function KpiTiles({ result }) {
  const k = result.kpis;
  const b = result.baseline_kpis;
  const d = (key) => (b ? k[key] - b[key] : undefined);
  return (
    <div className="grid grid-6">
      <StatTile icon={Users} label="Opérateurs" value={k.operators} delta={d("operators")} deltaDigits={0} foot={<span>min. théorique {k.n_min}</span>} />
      <StatTile
        icon={Gauge}
        label="Rendement"
        value={pct(k.efficiency)}
        delta={b ? (k.efficiency - b.efficiency) * 100 : undefined}
        deltaGoodWhen="up"
        deltaUnit=" pt"
        foot={<span>Tdef {num(k.tdef, 1)} s</span>}
      />
      <StatTile icon={Timer} label="Charge max / opérateur" value={num(k.max_load, 1)} unit="s" delta={d("max_load")} deltaUnit=" s" foot={<span>sat. {pct(k.max_saturation)}</span>} />
      <StatTile
        icon={AlertOctagon}
        label="Postes en surcharge"
        value={k.overloaded}
        delta={d("overloaded")}
        deltaDigits={0}
        foot={<span>Σ {num(k.overload_total, 1)} s</span>}
      />
      <StatTile icon={Zap} label="Pics VT > tolérance" value={k.peak_overloaded} delta={d("peak_overloaded")} deltaDigits={0} foot={<span>Σ dépass. {num(k.expected_overrun, 1)} s/véh.</span>} />
      <StatTile
        icon={TrendingUp}
        label="Cadence max"
        value={num(k.jph_max, 1)}
        unit="véh/h"
        delta={d("jph_max")}
        deltaGoodWhen="up"
        foot={
          <span>
            <Move size={12} /> {k.moves} transferts ({num(k.moved_time, 1)} s)
          </span>
        }
      />
    </div>
  );
}

export default function ResultView({ result, groups, title = "Résultat", extraTabs = [] }) {
  const nav = useNavigate();
  const [tab, setTab] = useState("yamazumi");
  const [mode, setMode] = useState("ttm");
  const stations = result.stations || [];
  const notes = result.diagnostics?.notes || [];
  const tdef = result.tdef;

  return (
    <div className="stack">
      <KpiTiles result={result} />
      {notes.length > 0 && (
        <Callout kind={result.kpis.overloaded > 0 ? "warn" : "info"}>
          {notes.map((n, i) => (
            <div key={i}>{n}</div>
          ))}
        </Callout>
      )}
      <Card
        title={title}
        sub={
          result.objective
            ? `${result.objective.label} — ${result.objective.description}`
            : undefined
        }
        actions={
          result.diagnostics ? (
            <span className="muted tiny">
              {result.diagnostics.units} unités · {result.diagnostics.locked_units} verrouillées
              {result.diagnostics.runtime_ms ? ` · calcul ${num(result.diagnostics.runtime_ms, 0)} ms` : ""}
            </span>
          ) : null
        }
      >
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "yamazumi", label: "Yamazumi" },
            { value: "plan", label: "Plan de ligne" },
            { value: "moves", label: `Transferts (${result.moves?.length || 0})` },
            { value: "compare", label: "Avant / après" },
            ...extraTabs.map((t) => ({ value: t.value, label: t.label })),
          ]}
        />
        {tab === "yamazumi" && (
          <ChartCard
            className="flat"
            title="Charges par poste après équilibrage"
            sub="Survolez un poste pour voir l'écart avec l'état actuel et les unités reçues / cédées."
            legend={yamazumiLegend(groups, mode)}
            table={yamazumiTable(stations.filter((s) => s.in_perimeter))}
            actions={
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: "ttm", label: "TTM" },
                  { value: "peak", label: "Pic VT" },
                ]}
              />
            }
          >
            <Yamazumi
              stations={stations}
              groups={groups}
              tdef={tdef}
              capPeak={result.cap_peak || tdef * 1.15}
              mode={mode}
              onSelect={(s) => nav(`/postes/${s.id}`)}
            />
          </ChartCard>
        )}
        {tab === "plan" && <LayoutGrid cells={stations} showDelta onSelect={(c) => nav(`/postes/${c.id}`)} />}
        {tab === "moves" && <MovesTable moves={result.moves || []} groups={groups} />}
        {tab === "compare" && <CompareTable stations={stations} tdef={tdef} />}
        {extraTabs.map((t) => (tab === t.value ? <div key={t.value}>{t.render()}</div> : null))}
      </Card>
    </div>
  );
}

export function MovesTable({ moves, groups }) {
  if (!moves.length) return <div className="empty">Aucun transfert : la gamme reste identique à l'état actuel.</div>;
  return (
    <DataTable
      rows={moves}
      searchKeys={["from", "to", "group", (m) => m.ops.map((o) => `${o.code} ${o.label}`).join(" ")]}
      columns={[
        { key: "lane", label: "Côté", render: (m) => SIDES[m.lane] || m.lane },
        {
          key: "group",
          label: "Groupe",
          render: (m) => (
            <span className="row" style={{ gap: 6 }}>
              <i className="swatch" style={{ background: groupColor(m.group, groups) }} />
              {m.group}
            </span>
          ),
        },
        { key: "order", label: "Ordre", num: true, render: (m) => m.order + 1 },
        {
          key: "from",
          label: "Transfert",
          render: (m) => (
            <span className="row mono" style={{ gap: 6 }}>
              {m.from} <ArrowRight size={13} /> <b>{m.to}</b>
            </span>
          ),
        },
        { key: "pitch_shift", label: "Δ pas", num: true, render: (m) => signed(m.pitch_shift, 0) },
        {
          key: "ops",
          label: "Opérations transférées",
          nosort: true,
          render: (m) => (
            <div className="stack" style={{ gap: 2 }}>
              {m.ops.map((o) => (
                <span key={o.id} className="small">
                  <span className="mono">{o.code}</span> {o.label} <span className="muted">({num(o.time, 1)} s)</span> <SrBadge sr={o.sr} />
                </span>
              ))}
            </div>
          ),
        },
        { key: "mix", label: "Charge TTM", num: true, render: (m) => `${num(m.mix, 2)} s` },
      ]}
    />
  );
}

function CompareTable({ stations, tdef }) {
  const rows = stations.filter((s) => s.in_perimeter);
  return (
    <DataTable
      rows={rows}
      searchKeys={["short", "label"]}
      columns={[
        { key: "short", label: "Poste", render: (s) => <b className="mono">{s.short}</b>, sort: (s) => s.pitch * 10 + "DAIGR".indexOf(s.side) },
        { key: "label", label: "Libellé", render: (s) => <span className="small">{s.label}</span> },
        { key: "k", label: "Opérateurs", num: true },
        { key: "ttm_base", label: "TTM avant (s)", num: true, render: (s) => num(s.ttm_base, 1) },
        { key: "ttm", label: "TTM après (s)", num: true, render: (s) => num(s.ttm, 1) },
        {
          key: "delta",
          label: "Écart",
          num: true,
          render: (s) => (
            <span style={{ color: s.delta > 0.05 ? "var(--critical-text)" : s.delta < -0.05 ? "var(--success-text)" : undefined }}>{signed(s.delta, 1)}</span>
          ),
        },
        { key: "units_in", label: "Reçues", num: true },
        { key: "units_out", label: "Cédées", num: true },
        { key: "saturation", label: "Saturation", num: true, render: (s) => (s.saturation === null ? "—" : pct(s.saturation)) },
        { key: "peak", label: "Pic VT / op.", num: true, render: (s) => num(s.k ? s.peak / s.k : 0, 1) },
        { key: "status", label: "État", render: (s) => <StatusBadge status={s.status} /> },
      ]}
      initialSort={{ key: "short", dir: "asc" }}
      emptyText={`Aucun poste (Tdef ${num(tdef, 0)} s)`}
    />
  );
}
