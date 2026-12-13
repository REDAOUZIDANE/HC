import { ImagePlus, PenLine, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import Annotator from "./Annotator";
import { AnnotatedPhoto, KEY_TYPES, KeyIcon } from "./marks";

// Faithful reproduction of the plant JES template (Job Element Sheet), A4 landscape.
// `editable` turns every cell into an inline field; photos are uploaded through `onUpload`.

const EPI = [
  [1, "Protecteur de poignet ou de bras"],
  [2, "Casquette"],
  [3, "Gants"],
  [4, "Protection auditive"],
  [5, "Lunettes"],
  [6, "Gants spéciaux"],
  [7, "Autre"],
];
const SIGNS = [
  ["sv_a", "SV A"],
  ["tl_a", "TL A"],
  ["sv_b", "SV B"],
  ["tl_b", "TL B"],
  ["sv_c", "SV C"],
  ["tl_c", "TL C"],
  ["eng", "Eng"],
];

function frDate(iso) {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function Cell({ editable, value, onChange, multiline = false, className = "", placeholder = "", type = "text", align }) {
  if (!editable) return <span className={className} style={align ? { textAlign: align, display: "block" } : undefined}>{value === null || value === undefined || value === "" ? " " : value}</span>;
  if (multiline) {
    return (
      <textarea
        className={`jes-input ${className}`}
        value={value ?? ""}
        placeholder={placeholder}
        rows={Math.max(1, String(value ?? "").split("\n").length)}
        onChange={(e) => onChange(e.target.value)}
        style={align ? { textAlign: align } : undefined}
      />
    );
  }
  return (
    <input
      className={`jes-input ${className}`}
      type={type}
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(e) => onChange(type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)}
      style={align ? { textAlign: align } : undefined}
    />
  );
}

async function resizeImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    const blob = await new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.88));
    return { blob: new File([blob], (file.name || "photo").replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }), width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PhotoSlot({ slot, photo, editable, onUpload, onRemove, onAnnotate, onLabel, onDeleteSlot, busy }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const pick = () => input.current && input.current.click();
  const handleFiles = async (files) => {
    const f = files && files[0];
    if (!f || !f.type.startsWith("image/")) return;
    const r = await resizeImage(f);
    onUpload(r.blob, r.width, r.height);
  };
  return (
    <div className="jes-slot">
      <div className="jes-slot-label">
        {editable ? <input className="jes-input center" value={slot.label} onChange={(e) => onLabel(e.target.value)} aria-label="Titre de l'illustration" /> : slot.label}
      </div>
      <div
        className={`jes-slot-photo ${over ? "over" : ""} ${!photo && editable ? "empty" : ""}`}
        onDragOver={(e) => {
          if (!editable) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (!editable) return;
          e.preventDefault();
          setOver(false);
          handleFiles(e.dataTransfer.files);
        }}
      >
        {photo ? (
          <AnnotatedPhoto src={photo.url} width={photo.width} height={photo.height} annotations={slot.annotations || []} className="jes-svg" />
        ) : editable ? (
          <button className="jes-drop" onClick={pick} disabled={busy}>
            <ImagePlus size={22} />
            <span>{busy ? "Envoi…" : "Ajouter une photo"}</span>
            <small>ou glisser-déposer</small>
          </button>
        ) : null}
        {editable && photo && (
          <div className="jes-slot-tools no-print">
            <button className="btn sm" onClick={onAnnotate} title="Annoter (cercles, flèches, pictos)">
              <PenLine size={13} />
            </button>
            <button className="btn sm" onClick={pick} title="Remplacer la photo">
              <RefreshCw size={13} />
            </button>
            <button className="btn sm" onClick={onRemove} title="Retirer la photo">
              <Trash2 size={13} />
            </button>
          </div>
        )}
        {editable && !photo && onDeleteSlot && (
          <button className="jes-slot-x no-print" onClick={onDeleteSlot} title="Supprimer cette case">
            <X size={12} />
          </button>
        )}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => handleFiles(e.target.files)} />
      </div>
    </div>
  );
}

export default function JesSheet({ jes, editable = false, onChange, onUpload, onRemovePhoto, uploading }) {
  const [annot, setAnnot] = useState(null);
  const set = (patch) => onChange && onChange({ ...jes, ...patch });
  const phases = jes.phases || [];
  const keys = jes.key_points || [];
  const rows = Math.max(4, phases.length, keys.length);
  const photos = Object.fromEntries((jes.photos || []).map((p) => [p.id, p]));
  const ill = jes.illustrations || [];
  const hist = jes.history || [];
  const creation = hist.find((h) => h.label === "Création") || hist[0];
  const last = hist.length > 1 ? hist[hist.length - 1] : null;
  const epi = new Set(jes.epi || []);
  // plant sheets list every operation they cover; drafts show their own operation code
  const opcode = jes.op_codes?.length ? jes.op_codes.join("   ") : jes.op_code;
  const pictos = jes.pictos_photo_id ? photos[jes.pictos_photo_id] : null;
  const signLabels = (jes.signatures && jes.signatures._labels) || {};

  const setPhase = (i, patch) => set({ phases: phases.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const setKey = (i, patch) => set({ key_points: keys.map((p, k) => (k === i ? { ...p, ...patch, auto: false } : p)) });
  const setSlot = (i, patch) => set({ illustrations: ill.map((s, k) => (k === i ? { ...s, ...patch } : s)) });

  return (
    <div className={`jes-sheet ${editable ? "editing" : ""}`}>
      {jes.status !== "valide" && <div className="jes-watermark">BROUILLON — à valider</div>}
      {/* ------------------------------------------------ header */}
      <div className="jes-head">
        <div className="jes-cell jes-h-num">
          <div className="jes-lbl">N° de l'opération:</div>
          <div className="jes-number">
            <Cell editable={editable} value={jes.number} onChange={(v) => set({ number: v })} align="center" />
          </div>
        </div>
        <div className="jes-cell jes-h-title">
          <div className="jes-opcode">{opcode}</div>
          <div className="jes-title">
            <Cell editable={editable} value={jes.title} onChange={(v) => set({ title: v })} multiline align="center" />
          </div>
        </div>
        <div className="jes-cell jes-h-height">
          <div className="jes-lbl">Hauteur de travail en mm</div>
          <div className="jes-height-row">
            <span className="jes-y">
              Cible:
              <Cell editable={editable} type="number" value={jes.work_height_target} onChange={(v) => set({ work_height_target: v })} />
            </span>
            <span className="jes-y">
              Réelle:
              <Cell editable={editable} type="number" value={jes.work_height_real} onChange={(v) => set({ work_height_real: v })} />
            </span>
          </div>
        </div>
        <div className="jes-cell jes-h-picto" aria-hidden="true">
          {pictos ? (
            <img className="jes-pictos-img" src={pictos.url} alt="" />
          ) : (
          <svg viewBox="0 0 120 40" width="100%" height="40">
            <circle cx={20} cy={20} r={15} fill="#1a7fc1" />
            <path d="M12 26c3-9 13-9 16 0" stroke="#fff" strokeWidth={3} fill="none" />
            <circle cx={20} cy={14} r={4} fill="#fff" />
            <circle cx={58} cy={20} r={15} fill="#1a7fc1" />
            <path d="M51 13h14v12a7 7 0 0 1-14 0z" fill="#fff" />
            <circle cx={100} cy={20} r={10} fill="#e0242b" />
          </svg>
          )}
        </div>
      </div>

      {/* ------------------------------------------------ vehicle / times / EPI */}
      <div className="jes-info">
        <div className="jes-info-grid">
          {[
            ["Type de véhicule", "vehicle_type"],
            ["Silhouette", "silhouette"],
            ["Option", "option"],
          ].map(([lbl, k]) => (
            <div key={k} className="jes-info-col">
              <div className="jes-th">{lbl}</div>
              <div className="jes-td big">
                <Cell editable={editable} value={jes[k]} onChange={(v) => set({ [k]: v })} align="center" />
              </div>
            </div>
          ))}
          {[
            ["Alerte Posture", "alert_posture"],
            ["Alerte charge physique", "alert_charge"],
          ].map(([lbl, k]) => (
            <div key={k} className="jes-info-col">
              <div className="jes-th small">{lbl}</div>
              <div className="jes-td big yellow">
                {editable ? (
                  <select className="jes-input center" value={jes[k] || "-"} onChange={(e) => set({ [k]: e.target.value })}>
                    <option value="-">-</option>
                    <option value="OUI">OUI</option>
                  </select>
                ) : (
                  jes[k] || "-"
                )}
              </div>
            </div>
          ))}
          {[
            ["Temps standard en seconde", "time_standard"],
            ["Temps Physique en seconde", "time_physical"],
          ].map(([lbl, k]) => (
            <div key={k} className="jes-info-col">
              <div className="jes-th small">{lbl}</div>
              <div className="jes-td big">
                <Cell editable={editable} type="number" value={jes[k]} onChange={(v) => set({ [k]: v })} align="center" />
              </div>
            </div>
          ))}
        </div>
        <div className="jes-epi">
          <div className="jes-th">EPI SPECIFIQUE</div>
          <div className="jes-epi-grid">
            {EPI.map(([n, lbl]) => (
              <button
                key={n}
                type="button"
                className={`jes-epi-item ${epi.has(n) ? "on" : ""}`}
                disabled={!editable}
                onClick={() => {
                  const next = new Set(epi);
                  if (next.has(n)) next.delete(n);
                  else next.add(n);
                  set({ epi: [...next].sort() });
                }}
              >
                {n}. {lbl}
              </button>
            ))}
            <div className="jes-epi-item prec">
              Précision si EPI 6 ou 7 :{" "}
              <Cell editable={editable} value={jes.epi_precision} onChange={(v) => set({ epi_precision: v })} />
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------ particular points + legend */}
      <div className="jes-pp">
        <div className="jes-band">Points particuliers de la JES</div>
        <div className="jes-band jes-legend">
          <span>Légende des Points clés</span>
          {KEY_TYPES.map((k) => (
            <span key={k.value} className="jes-legend-item">
              <KeyIcon type={k.value} size={15} />
              {k.label.replace("Sécurité / Ergonomie", "Sécurité Ergonomie").replace("Environnement", "Environ.")}
            </span>
          ))}
        </div>
        <div className="jes-pp-text">
          <Cell editable={editable} value={jes.particular_points} onChange={(v) => set({ particular_points: v })} multiline align="center" />
        </div>
      </div>

      {/* ------------------------------------------------ phases & key points */}
      <table className="jes-phases">
        <colgroup>
          <col style={{ width: "5%" }} />
          <col style={{ width: "33%" }} />
          <col style={{ width: "17%" }} />
          <col style={{ width: "5%" }} />
          <col style={{ width: "22%" }} />
          <col style={{ width: "18%" }} />
        </colgroup>
        <thead>
          <tr>
            <th>Phase</th>
            <th>Descriptions opérations élémentaires</th>
            <th>Savoir faire</th>
            <th>N°</th>
            <th>Points Clés</th>
            <th>Pourquoi ?</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, i) => {
            const ph = phases[i];
            const kp = keys[i];
            return (
              <tr key={i}>
                <td className="c">{ph ? (ph.n !== undefined ? ph.n : i + 1) : ""}</td>
                <td>
                  {ph ? (
                    <div className="jes-phase-cell">
                      <Cell editable={editable} value={ph.description} onChange={(v) => setPhase(i, { description: v })} multiline />
                      {editable && (
                        <button className="jes-row-x no-print" onClick={() => set({ phases: phases.filter((_, k) => k !== i) })} title="Supprimer la phase">
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  ) : (
                    ""
                  )}
                </td>
                <td>{ph ? <Cell editable={editable} value={ph.savoir_faire} onChange={(v) => setPhase(i, { savoir_faire: v })} multiline /> : ""}</td>
                <td className="c">
                  {kp ? (
                    kp.n !== undefined ? (
                      // plant numbering kept as written on the sheet (1.1, 2.3 …)
                      editable ? (
                        <input className="jes-input center" value={kp.n ?? ""} onChange={(e) => setKey(i, { n: e.target.value })} aria-label="Numéro du point clé" />
                      ) : (
                        kp.n
                      )
                    ) : editable ? (
                      <input className="jes-input center" type="number" min={1} max={20} value={kp.phase ?? ""} onChange={(e) => setKey(i, { phase: Number(e.target.value) || null })} aria-label="Phase concernée" />
                    ) : (
                      kp.phase ?? ""
                    )
                  ) : (
                    ""
                  )}
                </td>
                <td>
                  {kp && (kp.text || kp.why || editable) ? (
                    <div className={`jes-key ${kp.auto ? "auto" : ""}`}>
                      {editable ? (
                        <select className="jes-key-type" value={kp.type || ""} onChange={(e) => setKey(i, { type: e.target.value || null })} aria-label="Type de point clé">
                          <option value="">—</option>
                          {KEY_TYPES.map((k) => (
                            <option key={k.value} value={k.value}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {kp.type && <KeyIcon type={kp.type} size={15} />}
                      <Cell editable={editable} value={kp.text} onChange={(v) => setKey(i, { text: v })} multiline />
                      {editable && (
                        <button className="jes-row-x no-print" onClick={() => set({ key_points: keys.filter((_, k) => k !== i) })} title="Supprimer le point clé">
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  ) : (
                    ""
                  )}
                </td>
                <td>{kp ? <Cell editable={editable} value={kp.why} onChange={(v) => setKey(i, { why: v })} multiline /> : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {editable && (
        <div className="jes-add-row no-print">
          <button className="btn sm" onClick={() => set({ phases: [...phases, { description: "", savoir_faire: "" }] })}>
            <Plus size={13} /> Phase
          </button>
          <button className="btn sm" onClick={() => set({ key_points: [...keys, { type: "qualite", text: "", why: "", phase: phases.length || 1, auto: false }] })}>
            <Plus size={13} /> Point clé
          </button>
          {keys.some((k) => k.auto) && <span className="small muted">Les points clés en italique sont des suggestions automatiques : relisez-les avant validation.</span>}
        </div>
      )}

      {/* ------------------------------------------------ illustrations */}
      <div className="jes-band center">Illustrations (photos, dessins, OK/NOK ...)</div>
      <div className="jes-photos" style={{ gridTemplateColumns: `repeat(${Math.max(1, ill.length)}, minmax(0, 1fr))` }}>
        {ill.map((slot, i) => (
          <PhotoSlot
            key={`${slot.slot}-${i}`}
            slot={slot}
            photo={slot.photo_id ? photos[slot.photo_id] : null}
            editable={editable}
            busy={uploading === slot.slot}
            onUpload={(file, w, h) => onUpload && onUpload(slot.slot, file, w, h)}
            onRemove={() => onRemovePhoto && onRemovePhoto(slot.photo_id)}
            onAnnotate={() => setAnnot(i)}
            onLabel={(v) => setSlot(i, { label: v })}
            onDeleteSlot={ill.length > 1 ? () => set({ illustrations: ill.filter((_, k) => k !== i) }) : null}
          />
        ))}
      </div>
      {editable && ill.length < 7 && (
        <div className="jes-add-row no-print">
          <button
            className="btn sm"
            onClick={() => {
              let n = ill.length;
              while (ill.some((s) => s.slot === `extra${n}`)) n += 1;
              set({ illustrations: [...ill, { slot: `extra${n}`, label: `PHASE ${ill.length}`, photo_id: null, annotations: [] }] });
            }}
          >
            <Plus size={13} /> Case photo
          </button>
          <span className="small muted">Photos JPEG/PNG : réduites automatiquement à 1600 px avant envoi.</span>
        </div>
      )}

      {/* ------------------------------------------------ footer */}
      <div className="jes-foot">
        <table className="jes-sign">
          <thead>
            <tr>
              {SIGNS.map(([k, l]) => (
                <th key={k}>{signLabels[k] || l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {SIGNS.map(([k]) => (
                <td key={k}>
                  <Cell editable={editable} value={(jes.signatures || {})[k] || (editable ? "" : "-")} onChange={(v) => set({ signatures: { ...(jes.signatures || {}), [k]: v } })} align="center" />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
        <table className="jes-modif">
          <thead>
            <tr>
              <th>Version</th>
              <th>Modifications</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="c">{creation?.version ?? 0}</td>
              <td className="c b">Création</td>
              <td className="c">{frDate(creation?.date)}</td>
            </tr>
            <tr>
              <td className="c">{last ? last.version : jes.version ?? 0}</td>
              <td className="c b" title={last?.label}>
                {last ? (last.label === "Création" ? "Mise à jour" : last.label) : "Mise à jour"}
              </td>
              <td className="c">{frDate(last?.date || creation?.date)}</td>
            </tr>
            <tr>
              <td colSpan={2} className="small">
                Ref: <Cell editable={editable} value={jes.ref} onChange={(v) => set({ ref: v })} />
                <span className="jes-foot-title">{jes.title}</span>
              </td>
              <td className="c b big">1 / 1</td>
            </tr>
          </tbody>
        </table>
      </div>

      {annot !== null && ill[annot] && photos[ill[annot].photo_id] && (
        <Annotator
          photo={photos[ill[annot].photo_id]}
          label={ill[annot].label}
          value={ill[annot].annotations || []}
          onChange={(list) => setSlot(annot, { annotations: list })}
          onClose={() => setAnnot(null)}
        />
      )}
    </div>
  );
}
