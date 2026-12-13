import { ArrowLeftRight, Camera, Factory, FilePlus2, FileSpreadsheet, FileText, Printer, Search, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Callout, Card, Empty, ErrorBox, Loading, PageHeader, Segmented, SrBadge } from "../components/ui";
import { api, waitJob } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { num } from "../lib/format";
import { useFetch } from "../lib/hooks";
import { SIDES } from "../lib/palette";

const STATUS_JES = {
  valide: { label: "Validée", cls: "ok" },
  brouillon: { label: "Brouillon", cls: "warn" },
};

export default function JesRegistry() {
  const { meta, line: appLine, setLine } = useApp();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const codes = meta.lines.map((l) => l.code);
  const line = codes.includes(params.get("line")) ? params.get("line") : appLine;
  const scenario = params.get("scenario") || "";
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [tick, setTick] = useState(0);
  const [imp, setImp] = useState(null); // plant workbook import: {done, total, file, step, report}
  const fileInput = useRef(null);

  useEffect(() => {
    if (params.get("line") && params.get("line") !== appLine && codes.includes(params.get("line"))) setLine(params.get("line"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summary = useFetch(() => api.jesSummary(line), [line, tick]);
  const scenarios = useFetch(() => api.scenarios(line), [line]);
  const stations = summary.data?.stations || [];
  const stationId = Number(params.get("station")) || stations.find((s) => s.operations > 0)?.id || null;
  const detail = useFetch(() => (stationId ? api.jesStation(stationId, scenario) : Promise.resolve(null)), [stationId, scenario, tick]);

  const update = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v === null || v === "" || v === undefined ? next.delete(k) : next.set(k, String(v))));
    setParams(next, { replace: true });
  };

  const zones = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = {};
    stations
      .filter((s) => !q || `${s.short} ${s.label}`.toLowerCase().includes(q))
      .forEach((s) => (out[s.zone] ||= []).push(s));
    return out;
  }, [stations, query]);

  const run = async (key, fn, done) => {
    setBusy(key);
    setErr(null);
    setMsg(null);
    try {
      const r = await fn();
      setMsg(done(r));
      setTick((t) => t + 1);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };

  const st = detail.data?.station;
  const ops = detail.data?.operations || [];
  const sc = (scenarios.data || []).find((s) => String(s.id) === String(scenario));
  const missing = ops.filter((o) => !o.jes && !o.moved_out).length;

  // plant JES workbooks, one per request (each workbook can weigh ~10 MB with its photos)
  const importWorkbooks = async (fileList) => {
    const files = [...fileList].filter((f) => /\.(xlsx|xlsm)$/i.test(f.name) && !f.name.startsWith("~$"));
    if (!files.length) return;
    setErr(null);
    setMsg(null);
    setBusy("import");
    const total = { files: 0, sheets: 0, created: 0, updated: 0, photos: 0, unmatched: 0, drafts_removed: 0, drafts_created: 0, warnings: [], skipped: [] };
    try {
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        setImp({ done: i, total: files.length, file: f.name, step: "Envoi…" });
        try {
          const { job } = await api.jesImport(f);
          const r = await waitJob(job, (jb) => setImp({ done: i + (jb.progress || 0), total: files.length, file: f.name, step: jb.message }));
          for (const k of ["files", "sheets", "created", "updated", "photos", "unmatched", "drafts_removed", "drafts_created"]) total[k] += r[k] || 0;
          total.warnings.push(...(r.warnings || []));
          total.skipped.push(...(r.skipped || []));
        } catch (e) {
          total.warnings.push(`${f.name} : ${e.message}`);
        }
      }
      setImp({ done: files.length, total: files.length, report: total });
      setTick((t) => t + 1);
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const createOne = async (o) => {
    const origin = stations.find((s) => s.code === o.origin_station);
    const r = await api.jesGenerate({ station_id: origin?.id || stationId, op_id: o.op_id });
    if (r.ids?.[0]) nav(`/jes/${r.ids[0]}`);
    else setTick((t) => t + 1);
  };

  return (
    <div>
      <PageHeader
        title={`Fiches JES — ${line}`}
        sub="Chaque opération des gammes EQUINOX a sa JES : la JES réelle de l'usine quand le classeur Excel du poste a été importé (photos, points clés, signatures conservés), sinon une JES générée automatiquement depuis la gamme (brouillon à compléter). Choisissez une situation d'équilibrage pour voir les opérations que chaque poste reçoit ou cède."
        actions={
          <>
            <input ref={fileInput} type="file" accept=".xlsx,.xlsm" multiple hidden onChange={(e) => importWorkbooks(e.target.files)} />
            <button className="btn primary" disabled={!!busy} onClick={() => fileInput.current?.click()} title="Classeurs JES de l'usine : un fichier .xlsx par poste (feuilles JES1, JES2 …)">
              <FileSpreadsheet size={15} /> Importer des JES Excel (usine)
            </button>
            <button
              className="btn"
              disabled={!!busy}
              onClick={() => run("line", () => api.jesGenerate({ line }), (r) => `${r.created} fiche(s) JES créée(s) pour ${line}.`)}
            >
              <Wand2 size={15} /> Générer les JES manquantes ({line})
            </button>
          </>
        }
      />
      <div className="card" style={{ padding: 12, marginBottom: 14 }}>
        <div className="row" style={{ gap: 14 }}>
          <Segmented
            value={line}
            onChange={(v) => {
              setLine(v);
              update({ line: v, station: null, scenario: null });
            }}
            options={codes.map((c) => ({ value: c, label: c }))}
          />
          <label className="row small" style={{ gap: 8 }}>
            <ArrowLeftRight size={15} />
            Affectation des opérations
            <select className="select" style={{ minWidth: 320 }} value={scenario} onChange={(e) => update({ scenario: e.target.value })}>
              <option value="">État actuel — gamme EQUINOX</option>
              {(scenarios.data || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </label>
          {sc && (
            <button
              className="btn primary"
              disabled={!!busy}
              onClick={() => {
                if (!window.confirm(`Appliquer la situation « ${sc.code} — ${sc.name} » aux JES de ${line} ?\n\nLes JES transférées changent de poste et de numéro, leur version est incrémentée et elles repassent en brouillon.`)) return;
                run("apply", () => api.jesApplyScenario(line, sc.id), (r) => `${r.moved} JES transférée(s), ${r.updated} renumérotée(s) ou mise(s) à jour selon ${sc.code}.`);
              }}
            >
              Appliquer cette situation aux JES
            </button>
          )}
          {!sc && (
            <button
              className="btn"
              disabled={!!busy}
              title="Remet chaque JES sur son poste d'origine EQUINOX"
              onClick={() => {
                if (!window.confirm(`Remettre toutes les JES de ${line} sur leur poste d'origine (gamme EQUINOX) ?`)) return;
                run("reset", () => api.jesApplyScenario(line, null), (r) => `${r.updated} JES remise(s) sur leur poste d'origine.`);
              }}
            >
              Revenir à la gamme EQUINOX
            </button>
          )}
          <span className="spacer" />
          <span className="small muted">
            {summary.data
              ? `${summary.data.total} JES · ${summary.data.usine ?? 0} JES usine · ${summary.data.valide} validée(s)${summary.data.covered !== undefined ? ` · ${summary.data.covered}/${summary.data.operations} opérations couvertes` : ""}`
              : ""}
          </span>
        </div>
        {imp && (
          <div className="jes-import">
            {!imp.report ? (
              <>
                <div className="row small" style={{ justifyContent: "space-between" }}>
                  <span>
                    Import des JES usine — <b>{imp.file}</b> ({Math.min(imp.total, Math.floor(imp.done) + 1)}/{imp.total}) · {imp.step}
                  </span>
                  <span className="mono">{Math.round((imp.done / imp.total) * 100)} %</span>
                </div>
                <progress max={imp.total} value={imp.done} />
              </>
            ) : (
              <>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <b>
                    <Factory size={15} /> {imp.report.sheets} JES usine importées depuis {imp.report.files} classeur(s) — {imp.report.created} nouvelle(s), {imp.report.updated} mise(s) à jour,{" "}
                    {imp.report.photos} illustrations
                  </b>
                  <button className="btn sm ghost" onClick={() => setImp(null)}>
                    Fermer
                  </button>
                </div>
                <div className="small muted">
                  {imp.report.drafts_removed} brouillon(s) automatique(s) remplacé(s) par la JES réelle · {imp.report.drafts_created} brouillon(s) créé(s) pour les opérations sans JES usine
                  {imp.report.unmatched ? ` · ${imp.report.unmatched} JES dont les opérations ne sont plus dans la gamme (rattachées à leur poste)` : ""}
                  {imp.report.skipped.length ? ` · ${imp.report.skipped.length} fichier(s) sans feuille JES ignoré(s)` : ""}
                </div>
                {imp.report.warnings.length > 0 && (
                  <ul className="small">
                    {imp.report.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}
        {(msg || err) && (
          <div style={{ marginTop: 10 }}>
            {msg && <Callout>{msg}</Callout>}
            <ErrorBox error={err} />
          </div>
        )}
      </div>

      <div className="jes-layout">
        <aside className="card jes-stations">
          <div className="jes-search">
            <Search size={14} />
            <input className="input" placeholder="Poste ou libellé…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {!summary.data ? (
            <Loading />
          ) : (
            Object.entries(zones).map(([z, list]) => (
              <div key={z}>
                <div className="nav-section" style={{ color: "var(--text-3)", padding: "10px 12px 4px" }}>
                  Zone {z}
                </div>
                {list.map((s) => (
                  <button key={s.id} className={`jes-st ${s.id === stationId ? "on" : ""}`} onClick={() => update({ station: s.id })} disabled={!s.operations}>
                    <span className="mono">{s.short}</span>
                    <span className="ellipsis">{s.label}</span>
                    <span
                      className={`jes-st-count ${s.usine_ops ? "plant" : ""}`}
                      title={s.covered !== undefined ? `${s.covered} opération(s) sur ${s.operations} ont une JES, dont ${s.usine_ops} par une JES usine` : `${s.total} JES sur ${s.operations} opérations`}
                    >
                      {s.operations ? `${s.covered ?? s.total}/${s.operations}` : "—"}
                    </span>
                  </button>
                ))}
              </div>
            ))
          )}
        </aside>

        <div className="stack" style={{ minWidth: 0 }}>
          {detail.error && <ErrorBox error={detail.error} />}
          {!st ? (
            <Card>
              <Loading />
            </Card>
          ) : (
            <Card
              title={
                <span>
                  <span className="mono">{st.short}</span> — {st.label}
                </span>
              }
              sub={`${st.line} · zone ${st.zone} · pas ${st.pitch} · côté ${SIDES[st.side] || st.side} · ${st.effectif} opérateur(s) · hauteur de travail ${st.hauteur ? `${num(st.hauteur, 0)} mm` : "—"}${detail.data.scenario ? ` · affectation ${detail.data.scenario.code}` : ""}`}
              actions={
                <>
                  <Link className="btn sm" to={`/postes/${st.id}`}>
                    Fiche du poste
                  </Link>
                  <button
                    className="btn sm"
                    disabled={!!busy || !missing}
                    onClick={() => run("station", () => api.jesGenerate({ station_id: st.id }), (r) => `${r.created} JES créée(s) pour ${st.short}.`)}
                  >
                    <FilePlus2 size={14} /> Générer les JES du poste {missing ? `(${missing})` : ""}
                  </button>
                  <Link className="btn sm primary" to={`/jes/impression?station=${encodeURIComponent(st.code)}`} target="_blank">
                    <Printer size={14} /> Imprimer
                  </Link>
                </>
              }
            >
              {sc && (
                <div style={{ marginBottom: 10 }}>
                  <Callout>
                    Vue selon <b>{sc.code}</b> : les opérations reçues d'autres postes sont marquées « reçue de », celles cédées « cédée à ». Les numéros JES définitifs sont attribués quand vous
                    appliquez la situation aux JES.
                  </Callout>
                </div>
              )}
              {!ops.length ? (
                <Empty>Aucune opération de travail sur ce poste.</Empty>
              ) : (
                <div className="jes-op-list">
                  {ops.map((o) => {
                    const j = o.jes;
                    const stj = j ? STATUS_JES[j.status] || STATUS_JES.brouillon : null;
                    return (
                      <div key={`${o.origin_station}-${o.op_id}`} className={`jes-op ${o.moved_out ? "out" : ""} ${o.moved_from ? "in" : ""}`}>
                        <div className="jes-op-thumb">
                          {j?.cover_photo ? <img src={`/api/jes/photos/${j.cover_photo}`} alt="" loading="lazy" /> : <FileText size={22} />}
                        </div>
                        <div className="jes-op-main">
                          <div className="row" style={{ gap: 8 }}>
                            <b className="mono">{o.moved_out ? "—" : `JES ${o.index}`}</b>
                            {j && <span className="mono small muted">{j.number}</span>}
                            {j?.source === "usine" && (
                              <span className="badge info" title={`Classeur ${j.origin_file} · feuille ${j.origin_sheet}`}>
                                <Factory size={12} /> JES usine{j.ops > 1 ? ` · ${j.ops} opérations` : ""}
                              </span>
                            )}
                            {o.moved_from && <span className="badge info">reçue de {o.moved_from}</span>}
                            {o.moved_out && <span className="badge warn">cédée à {o.moved_to}</span>}
                            <SrBadge sr={o.sr} />
                          </div>
                          <div className="jes-op-title">{o.title}</div>
                          <div className="small muted">
                            <span className="mono">{o.op_code}</span> · {num(o.time, 1)} s · {o.condition}
                          </div>
                        </div>
                        <div className="jes-op-side">
                          {j ? (
                            <>
                              <span className={`badge ${stj.cls}`}>
                                {stj.label} · v{j.version}
                              </span>
                              <span className="small muted row" style={{ gap: 4 }}>
                                <Camera size={13} /> {j.photos}
                              </span>
                              <Link className="btn sm primary" to={`/jes/${j.id}`}>
                                Ouvrir
                              </Link>
                            </>
                          ) : (
                            <button className="btn sm" onClick={() => createOne(o)}>
                              <FilePlus2 size={14} /> Créer la JES
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {(detail.data?.unmatched || []).length > 0 && (
                <div className="jes-others">
                  <div className="small muted" style={{ marginBottom: 6 }}>
                    Autres JES usine rattachées à ce poste (opérations absentes de la gamme actuelle, ou déjà couvertes par une autre feuille) :
                  </div>
                  <div className="jes-op-list">
                    {detail.data.unmatched.map((j) => (
                      <div key={j.id} className="jes-op">
                        <div className="jes-op-thumb">{j.cover_photo ? <img src={`/api/jes/photos/${j.cover_photo}`} alt="" loading="lazy" /> : <FileText size={22} />}</div>
                        <div className="jes-op-main">
                          <div className="row" style={{ gap: 8 }}>
                            <span className="mono small">{j.number}</span>
                            <span className="badge info">
                              <Factory size={12} /> JES usine
                            </span>
                          </div>
                          <div className="jes-op-title">{j.title}</div>
                          <div className="small muted">
                            {j.origin_file} · {j.origin_sheet}
                          </div>
                        </div>
                        <div className="jes-op-side">
                          <Link className="btn sm primary" to={`/jes/${j.id}`}>
                            Ouvrir
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
