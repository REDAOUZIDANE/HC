import { Archive, CheckCircle2, Database, Download, FileSpreadsheet, RefreshCw, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import DataTable from "../components/DataTable";
import { Callout, Card, ErrorBox, Loading, PageHeader, Segmented, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { date, int, num } from "../lib/format";
import { useFetch } from "../lib/hooks";

export default function ImportPage() {
  const { meta, refresh, version } = useApp();
  const input = useRef(null);
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false);
  const [calibrate, setCalibrate] = useState(true);
  const [mode, setMode] = useState("merge");
  const [busy, setBusy] = useState(null);
  const [report, setReport] = useState(null);
  const [err, setErr] = useState(null);
  const logs = useFetch(() => api.imports(), [version]);
  const ds = meta?.dataset;

  const add = (list) => {
    const csv = [...list].filter((f) => f.name.toLowerCase().endsWith(".csv"));
    setFiles((cur) => {
      const names = new Set(cur.map((f) => f.name));
      return [...cur, ...csv.filter((f) => !names.has(f.name))];
    });
  };

  const upload = async () => {
    setBusy("upload");
    setErr(null);
    setReport(null);
    try {
      const r = await api.importFiles(files, calibrate, mode);
      setReport(r);
      setFiles([]);
      refresh();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };

  const reimport = async () => {
    if (!window.confirm("Réimporter tous les exports du dossier de référence ? Les situations enregistrées seront recalculées à partir du catalogue standard.")) return;
    setBusy("ref");
    setErr(null);
    setReport(null);
    try {
      const r = await api.importReference();
      setReport(r);
      refresh();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Import des exports EQUINOX"
        sub="Chargez les fichiers CSV « Analyse de poste » exportés d'EQUINOX (un fichier par poste). Le moteur reconstruit les gammes, les véhicules types, la logique de diversité et recalcule tous les indicateurs et situations."
        actions={
          <button className="btn" onClick={reimport} disabled={!!busy}>
            {busy === "ref" ? <Spinner /> : <RefreshCw size={15} />} Réimporter le jeu de référence
          </button>
        }
      />
      <div className="grid grid-3">
        <Card className="span-2" title="Téléverser des fichiers">
          <div
            className={`dropzone ${over ? "over" : ""}`}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              add(e.dataTransfer.files);
            }}
            role="button"
            tabIndex={0}
          >
            <Upload size={28} />
            <div style={{ marginTop: 8, fontWeight: 600, color: "var(--text)" }}>Déposez les fichiers CSV ici ou cliquez pour les choisir</div>
            <div className="small">Exports EQUINOX « Analyse de poste » (séparateur « ; », encodage Windows ou UTF-8)</div>
            <input ref={input} type="file" accept=".csv" multiple hidden onChange={(e) => add(e.target.files)} />
          </div>
          {files.length > 0 && (
            <div className="mt-16">
              <div className="row between mb-12">
                <b>{files.length} fichier(s) prêt(s)</b>
                <button className="btn ghost sm" onClick={() => setFiles([])}>
                  <X size={13} /> Vider
                </button>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {files.map((f) => (
                  <span key={f.name} className="badge outline">
                    <FileSpreadsheet size={12} /> {f.name} · {num(f.size / 1024, 0)} ko
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="row mt-16">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "merge", label: "Mettre à jour les postes" },
                { value: "replace", label: "Remplacer tout le jeu" },
              ]}
            />
            <label className="check">
              <input type="checkbox" checked={calibrate} onChange={(e) => setCalibrate(e.target.checked)} />
              Calibrer les temps sur les charges VT EQUINOX (recommandé)
            </label>
            <button className="btn primary" onClick={upload} disabled={!files.length || !!busy} style={{ marginLeft: "auto" }}>
              {busy === "upload" ? <Spinner /> : <Upload size={15} />} Importer
            </button>
          </div>
          <div className="small muted mt-8">
            {mode === "merge"
              ? "Les postes téléversés remplacent leur version précédente dans le dossier de référence ; les autres postes sont conservés, puis toute la ligne est recalculée."
              : "Le jeu de données actif est remplacé uniquement par les fichiers téléversés (les postes absents disparaissent)."}
          </div>
          {busy === "upload" && <div className="mt-16"><Loading label="Analyse, calibration et recalcul des situations…" /></div>}
          {err && (
            <div className="mt-16">
              <ErrorBox error={err} />
              {Array.isArray(err.details) &&
                err.details.map((d, i) => (
                  <div key={i} className="small muted">
                    {d.file} : {d.message}
                  </div>
                ))}
            </div>
          )}
          {report && <ImportReport report={report} />}
        </Card>
        <Card title="Jeu de données actif" actions={<Database size={16} color="var(--text-2)" />}>
          {ds ? (
            <dl className="kv">
              <dt>Usine</dt>
              <dd>{ds.plant}</dd>
              <dt>Hypothèse</dt>
              <dd>{ds.hypothese}</dd>
              <dt>Programme</dt>
              <dd>{ds.programme}</dd>
              <dt>Auteur EQUINOX</dt>
              <dd>{ds.author || "—"}</dd>
              <dt>Export</dt>
              <dd>{ds.exported_at || "—"}</dd>
              <dt>Import</dt>
              <dd>{date(ds.imported_at)}</dd>
              <dt>Lignes</dt>
              <dd>{meta.lines.map((l) => `${l.code} (Tdef ${l.tdef} s)`).join(" · ")}</dd>
              <dt>Calibration</dt>
              <dd>{ds.calibrated ? "activée" : "désactivée"}</dd>
              <dt>Source</dt>
              <dd className="small" style={{ wordBreak: "break-all" }}>
                {ds.source}
              </dd>
            </dl>
          ) : (
            <div className="muted">Aucune donnée importée.</div>
          )}
        </Card>
      </div>

      <BackupCard onRestored={refresh} />

      <Card className="mt-16" title="Format attendu" sub="Ce que le moteur lit dans chaque export">
        <div className="grid grid-3 small">
          <div>
            <b>En-tête du poste</b>
            <div className="muted">
              Usine, hypothèse, programme, code poste (ex. 1HC1A01R : ligne HC1, zone A, pas 01, côté R), libellé, effectif, Tdef, TTM, volumes,
              disponibilités, % OC, stabilité, Cr, poids ergonomique.
            </div>
          </div>
          <div>
            <b>Véhicules types (VT)</b>
            <div className="muted">
              Charge, volume et pourcentage de chaque VT. Les colonnes VT de la gamme indiquent, pour chaque opération, les VT concernés : le moteur
              en déduit la famille et les options (motorisation, direction) de chaque VT.
            </div>
          </div>
          <div>
            <b>Gamme</b>
            <div className="muted">
              Rang (ordre synoptique), code, type (M, OC, E, Q, A…), libellé, temps, condition de diversité (familles et options LCDV), classe S/R.
              Les rangs « - » sont hors charge.
            </div>
          </div>
        </div>
      </Card>

      <Card className="mt-16" title="Journal d'import" sub={logs.data ? `Dossier de référence : ${logs.data.data_dir}` : ""}>
        {logs.error && <ErrorBox error={logs.error} />}
        {!logs.data ? (
          <Loading />
        ) : (
          <DataTable
            rows={logs.data.logs}
            pageSize={20}
            searchKeys={["file", "station", "message"]}
            columns={[
              { key: "file", label: "Fichier", render: (l) => <span className="mono small">{l.file}</span> },
              { key: "station", label: "Poste", render: (l) => <span className="mono">{l.station || "—"}</span> },
              {
                key: "status",
                label: "État",
                render: (l) => <span className={`badge ${l.status === "ok" ? "ok" : l.status === "warning" ? "warn" : "over"}`}>{l.status}</span>,
              },
              { key: "message", label: "Message", render: (l) => <span className="small">{l.message}</span> },
              { key: "at", label: "Date", render: (l) => <span className="small">{date(l.at)}</span> },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

function ImportReport({ report }) {
  return (
    <div className="mt-16">
      <Callout icon={CheckCircle2}>
        <b>Import réussi</b> — {report.stations} postes, {num(report.operations, 0)} opérations.{" "}
        {Object.entries(report.lines || {})
          .map(([c, l]) => `${c} : ${l.stations} postes`)
          .join(" · ")}
        {report.added?.length ? ` · ajoutés : ${report.added.join(", ")}` : ""}
        {report.replaced?.length ? ` · mis à jour : ${report.replaced.join(", ")}` : ""}
        {report.duplicates?.length ? ` · doublons ignorés : ${report.duplicates.join(", ")}` : ""}
      </Callout>
      {report.errors?.length > 0 && (
        <div className="mt-8">
          <Callout kind="warn">
            {report.errors.length} fichier(s) rejeté(s) :{" "}
            {report.errors.map((e) => `${e.file} (${e.message})`).join(" · ")}
          </Callout>
        </div>
      )}
    </div>
  );
}

// Full backup of this server (database + JES photos), restored on another server (PC -> online server)
function BackupCard({ onRestored }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [err, setErr] = useState(null);

  const restore = async (file) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    const ok = window.confirm(
      `Remplacer TOUTES les données de ce serveur (gammes, scénarios, JES et photos) par celles de « ${file.name} » ?\n\nUne copie de la base actuelle est gardée sur le serveur.`,
    );
    if (!ok) return;
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      const r = await api.backupRestore(file);
      setDone(r);
      onRestored?.();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      className="mt-16"
      title="Sauvegarde complète"
      sub="Base de données et photos des JES, dans un seul fichier : pour garder une copie ou transférer les données vers un autre serveur."
      actions={<Archive size={16} color="var(--text-2)" />}
    >
      <div className="row">
        <a className="btn" href={api.backupUrl()} download>
          <Download size={15} /> Télécharger la sauvegarde
        </a>
        <button className="btn" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? <Spinner /> : <Upload size={15} />} Restaurer une sauvegarde…
        </button>
        <input ref={input} type="file" accept=".zip,application/zip" hidden onChange={(e) => restore(e.target.files[0])} />
      </div>
      {busy && <div className="muted small mt-8">Envoi et restauration en cours : cela peut prendre une minute…</div>}
      {err && (
        <div className="mt-8">
          <ErrorBox error={err} />
        </div>
      )}
      {done && (
        <div className="mt-8">
          <Callout icon={CheckCircle2}>
            Sauvegarde du {date(done.created)} restaurée : {int(done.counts.stations)} postes, {int(done.counts.operations)} opérations,{" "}
            {int(done.counts.jes ?? 0)} JES et {int(done.photos)} photos.
          </Callout>
        </div>
      )}
    </Card>
  );
}
