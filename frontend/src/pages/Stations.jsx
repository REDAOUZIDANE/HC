import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import DataTable from "../components/DataTable";
import LayoutGrid from "../components/LayoutGrid";
import { Card, ErrorBox, Field, Loading, Meter, PageHeader, Segmented, StatusBadge } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { num, pct, signed } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { SIDES, STATUS } from "../lib/palette";

export default function Stations() {
  const { line, version } = useApp();
  const nav = useNavigate();
  const [metric, setMetric] = useState("saturation");
  const [zone, setZone] = useState("");
  const [side, setSide] = useState("");
  const [status, setStatus] = useState("");
  const { data, error } = useFetch(() => Promise.all([api.line(line), api.stations(line)]), [line, version]);

  const rows = useMemo(() => {
    if (!data) return [];
    const res = Object.fromEntries(data[0].stations.map((s) => [s.id, s]));
    return data[1].map((r) => ({ ...r, k: res[r.id]?.k ?? r.effectif, in_perimeter: res[r.id]?.in_perimeter ?? r.effectif > 0 }));
  }, [data]);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const [detail] = data;
  const zones = [...new Set(rows.map((r) => r.zone))].sort();
  const sides = [...new Set(rows.map((r) => r.side))];
  const filtered = rows.filter((r) => (!zone || r.zone === zone) && (!side || r.side === side) && (!status || r.status === status));

  return (
    <div>
      <PageHeader
        title={`Analyse des postes — ${line}`}
        sub="Chaque poste est issu d'un export EQUINOX « Analyse de poste » : en-tête (Tdef, TTM, disponibilités, stabilité, ergonomie), véhicules types (VT) et gamme ordonnée. Les charges sont recalculées par le moteur à partir des opérations."
      />
      <Card
        title="Plan de ligne"
        sub="Disposition des postes par pas et par côté du véhicule (cf. LAYOUT HC). Cliquez sur un poste pour ouvrir sa fiche."
        actions={
          <Segmented
            value={metric}
            onChange={setMetric}
            options={[
              { value: "saturation", label: "Charge TTM" },
              { value: "peak", label: "Pic VT" },
            ]}
          />
        }
      >
        <LayoutGrid cells={detail.stations} metric={metric} onSelect={(c) => nav(`/postes/${c.id}`)} />
      </Card>

      <Card className="mt-16" title="Fiches postes" sub={`${filtered.length} postes · TTM EQUINOX comparé au TTM recalculé (écart de calibration ≤ 0,75 s)`}>
        <DataTable
          rows={filtered}
          onRowClick={(r) => nav(`/postes/${r.id}`)}
          searchKeys={["short", "code", "label", "criticite"]}
          initialSort={{ key: "pitch", dir: "asc" }}
          rowClass={(r) => (r.in_perimeter ? "" : "dim")}
          tools={
            <>
              <Field>
                <select className="select input" value={zone} onChange={(e) => setZone(e.target.value)}>
                  <option value="">Toutes les zones</option>
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      Zone {z}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <select className="select input" value={side} onChange={(e) => setSide(e.target.value)}>
                  <option value="">Tous les côtés</option>
                  {sides.map((s) => (
                    <option key={s} value={s}>
                      {SIDES[s] || s}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <select className="select input" value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">Tous les états</option>
                  {Object.entries(STATUS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          }
          columns={[
            { key: "short", label: "Poste", render: (r) => <b className="mono">{r.short}</b>, sort: (r) => r.pitch * 10 + "DAIGR".indexOf(r.side) },
            { key: "label", label: "Libellé", render: (r) => <span className="small">{r.label}</span> },
            { key: "pitch", label: "Pas", num: true },
            { key: "side", label: "Côté", render: (r) => SIDES[r.side] || r.side },
            { key: "effectif", label: "Eff.", num: true, title: "Effectif EQUINOX" },
            { key: "ttm_equinox", label: "TTM EQUINOX", num: true, render: (r) => num(r.ttm_equinox, 1) },
            { key: "ttm", label: "TTM calculé", num: true, render: (r) => num(r.ttm, 1) },
            {
              key: "calib_residual",
              label: "Écart",
              num: true,
              title: "Écart maximal entre charges VT EQUINOX et charges recalculées",
              render: (r) => (r.calib_residual === null || r.calib_residual === undefined ? "—" : signed(r.calib_residual, 2)),
            },
            { key: "peak", label: "Pic VT", num: true, render: (r) => num(r.peak, 1) },
            {
              key: "saturation",
              label: "Saturation",
              render: (r) =>
                r.saturation === null || r.saturation === undefined ? (
                  <span className="muted">—</span>
                ) : (
                  <div className="meter-row">
                    <Meter value={r.saturation} status={r.status} />
                    <span className="num small">{pct(r.saturation, 0)}</span>
                  </div>
                ),
            },
            { key: "n_vt", label: "VT", num: true },
            { key: "n_ops", label: "Opér.", num: true },
            { key: "stabilite", label: "Stabilité", render: (r) => <span className="small">{r.stabilite || "—"}</span> },
            { key: "poids_ergo", label: "Ergo.", render: (r) => <span className="small">{r.poids_ergo || "—"}</span> },
            { key: "criticite", label: "Criticité", render: (r) => (r.criticite ? <span className="badge outline">{r.criticite}</span> : "") },
            { key: "status", label: "État", render: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      </Card>
    </div>
  );
}
