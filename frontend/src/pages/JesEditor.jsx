import { ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight, Factory, Printer, RotateCcw, Save, Trash2, Wand2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import JesSheet from "../components/jes/JesSheet";
import { ErrorBox, Loading } from "../components/ui";
import { api } from "../lib/api";
import { date } from "../lib/format";

export default function JesEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const [jes, setJes] = useState(null);
  const [saved, setSaved] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(null);
  const [edit, setEdit] = useState(true);
  const dirty = jes && saved && JSON.stringify(strip(jes)) !== JSON.stringify(strip(saved));

  function strip(j) {
    const { photos, siblings, station, updated_at, ...rest } = j;
    return rest;
  }

  useEffect(() => {
    let alive = true;
    setJes(null);
    setErr(null);
    api
      .jes(id)
      .then((j) => {
        if (!alive) return;
        setJes(j);
        setSaved(j);
        setEdit(j.source !== "usine"); // plant sheets open read-only (validated documents)
      })
      .catch((e) => alive && setErr(e));
    return () => {
      alive = false;
    };
  }, [id]);

  const save = useCallback(
    async (extra = {}) => {
      if (!jes) return;
      setBusy(true);
      setErr(null);
      try {
        const payload = {
          title: jes.title,
          number: jes.number,
          vehicle_type: jes.vehicle_type,
          silhouette: jes.silhouette,
          option: jes.option,
          alert_posture: jes.alert_posture,
          alert_charge: jes.alert_charge,
          time_standard: jes.time_standard,
          time_physical: jes.time_physical,
          work_height_target: jes.work_height_target,
          work_height_real: jes.work_height_real,
          epi: jes.epi,
          epi_precision: jes.epi_precision,
          particular_points: jes.particular_points,
          phases: jes.phases,
          key_points: jes.key_points,
          illustrations: jes.illustrations,
          signatures: jes.signatures,
          ref: jes.ref,
          ...extra,
        };
        const j = await api.jesUpdate(jes.id, payload);
        setJes(j);
        setSaved(j);
      } catch (e) {
        setErr(e);
      } finally {
        setBusy(false);
      }
    },
    [jes],
  );

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        if (dirty) save();
      }
    };
    const onLeave = (e) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [dirty, save]);

  const upload = async (slot, file, w, h) => {
    setUploading(slot);
    setErr(null);
    try {
      const r = await api.jesUploadPhoto(jes.id, file, slot, w, h);
      const apply = (j) => ({
        ...j,
        photos: [...(j.photos || []), r.photo],
        illustrations: (j.illustrations || []).map((s) => (s.slot === slot ? { ...s, photo_id: r.photo.id, annotations: [] } : s)),
      });
      setJes((j) => apply(j));
      setSaved((j) => apply(j));
    } catch (e) {
      setErr(e);
    } finally {
      setUploading(null);
    }
  };

  const removePhoto = async (pid) => {
    if (!window.confirm("Retirer cette photo de la JES ?")) return;
    try {
      await api.jesDeletePhoto(pid);
      const apply = (j) => ({
        ...j,
        photos: (j.photos || []).filter((p) => p.id !== pid),
        illustrations: (j.illustrations || []).map((s) => (s.photo_id === pid ? { ...s, photo_id: null, annotations: [] } : s)),
      });
      setJes((j) => apply(j));
      setSaved((j) => apply(j));
    } catch (e) {
      setErr(e);
    }
  };

  if (err && !jes) return <ErrorBox error={err} />;
  if (!jes) return <Loading label="Chargement de la JES…" />;
  const sib = jes.siblings || [];
  const pos = sib.findIndex((s) => s.id === jes.id);
  const prev = pos > 0 ? sib[pos - 1] : null;
  const next = pos >= 0 && pos < sib.length - 1 ? sib[pos + 1] : null;
  const go = (j) => {
    if (dirty && !window.confirm("Des modifications ne sont pas enregistrées. Continuer ?")) return;
    nav(`/jes/${j.id}`);
  };

  return (
    <div className="jes-editor">
      <div className="jes-toolbar card no-print">
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn sm ghost" to={`/jes?line=${jes.line_code}${jes.station ? `&station=${jes.station.id}` : ""}`}>
            <ArrowLeft size={15} /> {jes.station ? jes.station.short : "Registre"}
          </Link>
          <button className="btn sm" disabled={!prev} onClick={() => go(prev)} title={prev?.number}>
            <ChevronLeft size={15} />
          </button>
          <span className="small mono">
            {pos + 1} / {sib.length}
          </span>
          <button className="btn sm" disabled={!next} onClick={() => go(next)} title={next?.number}>
            <ChevronRight size={15} />
          </button>
          <b className="mono">{jes.number}</b>
          <span className={`badge ${jes.status === "valide" ? "ok" : "warn"}`}>{jes.status === "valide" ? "Validée" : "Brouillon"}</span>
          {jes.source === "usine" ? (
            <span className="badge info" title={`Classeur ${jes.origin_file} · feuille ${jes.origin_sheet}`}>
              <Factory size={12} /> JES usine
            </span>
          ) : (
            jes.source === "auto" && <span className="badge">Générée depuis la gamme</span>
          )}
          <span className="small muted">
            v{jes.version} · modifiée le {date(jes.updated_at)}
            {jes.source === "usine" ? ` · ${jes.origin_file} / ${jes.origin_sheet}${(jes.op_codes || []).length > 1 ? ` · ${jes.op_codes.length} opérations` : ""}` : ""}
            {jes.origin_station_code !== jes.station_code ? ` · gamme d'origine ${jes.origin_station_code}` : ""}
          </span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <label className="check small">
            <input type="checkbox" checked={edit} onChange={(e) => setEdit(e.target.checked)} /> Mode édition
          </label>
          {jes.source !== "usine" && <button
            className="btn sm"
            onClick={async () => {
              if (!window.confirm("Recalculer titre, phases, temps et points clés depuis la gamme EQUINOX ? Les photos sont conservées.")) return;
              setBusy(true);
              try {
                const j = await api.jesRegenerate(jes.id);
                setJes(j);
                setSaved(j);
              } catch (e) {
                setErr(e);
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy}
          >
            <Wand2 size={14} /> Depuis la gamme
          </button>}
          {jes.status === "valide" ? (
            <button className="btn sm" disabled={busy} onClick={() => save({ status: "brouillon" })}>
              <RotateCcw size={14} /> Repasser en brouillon
            </button>
          ) : (
            <button
              className="btn sm"
              disabled={busy}
              onClick={() => {
                const auto = (jes.key_points || []).some((k) => k.auto);
                if (auto && !window.confirm("Des points clés sont encore des suggestions automatiques. Valider quand même ?")) return;
                save({ status: "valide", key_points: (jes.key_points || []).map((k) => ({ ...k, auto: false })) });
              }}
            >
              <CheckCircle2 size={14} /> Valider
            </button>
          )}
          <button
            className="btn sm"
            disabled={busy || !dirty}
            onClick={() => save({ bump_version: true, bump_label: "Mise à jour" })}
            title="Enregistrer en créant une nouvelle version (historique)"
          >
            Nouvelle version
          </button>
          <button
            className="btn sm"
            onClick={() => {
              if (dirty && !window.confirm("Imprimer la dernière version enregistrée ? Les modifications en cours ne seront pas imprimées.")) return;
              window.open(`/jes/impression?ids=${jes.id}`, "_blank");
            }}
          >
            <Printer size={14} /> Imprimer
          </button>
          <button
            className="btn sm"
            onClick={async () => {
              if (!window.confirm(`Supprimer définitivement ${jes.number} et ses photos ?`)) return;
              await api.jesDelete(jes.id);
              nav(`/jes?line=${jes.line_code}${jes.station ? `&station=${jes.station.id}` : ""}`);
            }}
          >
            <Trash2 size={14} />
          </button>
          <button className="btn sm primary" disabled={busy || !dirty} onClick={() => save()}>
            <Save size={14} /> {dirty ? "Enregistrer" : "Enregistré"}
          </button>
        </div>
      </div>
      <ErrorBox error={err} />
      <div className="jes-paper">
        <JesSheet jes={jes} editable={edit} onChange={setJes} onUpload={upload} onRemovePhoto={removePhoto} uploading={uploading} />
      </div>
    </div>
  );
}
