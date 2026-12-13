import { Camera, Eye, EyeOff, Pause, Play, RotateCcw, Settings2, X } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Segmented, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useApp } from "../lib/AppContext";
import { num, pct } from "../lib/format";
import { useFetch, useLocalState } from "../lib/hooks";
import { readCss } from "../three/layout";
import Scene3D from "../three/Scene3D";
import { LineSim } from "../three/sim";

const DEFAULT_OPTS = { drift: null, cv: 0.05, seed: 42, sequencing: "aleatoire", usePeak: false };
const SPEEDS = [1, 5, 15, 60];
const SIDE_LABEL = { D: "Droite", G: "Gauche", A: "Avant", R: "Arrière", I: "Intérieur" };
const ANDON = { green: "Marche normale", amber: "Glissement (pas suivant)", red: "Arrêt de chaîne provoqué" };

class GLBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="sim3d-fallback">
          <h3>Impossible d'initialiser la 3D</h3>
          <p>
            Le navigateur n'a pas pu créer de contexte WebGL 2 ({String(this.state.error.message || this.state.error)}). Activez l'accélération
            matérielle du navigateur ou utilisez la page « Simulation stochastique ».
          </p>
          <Link className="btn" to="/simulation">
            Ouvrir la simulation stochastique
          </Link>
        </div>
      );
    }
    return this.props.children;
  }
}

function fmtClock(s) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function Sparkline({ values, nominal, width = 250, height = 38 }) {
  if (values.length < 2) return <div style={{ height }} />;
  const max = Math.max(nominal * 1.08, ...values);
  const min = Math.min(nominal * 0.6, ...values);
  const x = (i) => (i / (values.length - 1)) * width;
  const y = (v) => height - 3 - ((v - min) / (max - min || 1)) * (height - 6);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <svg width={width} height={height} aria-label="Cadence glissante">
      <line x1={0} x2={width} y1={y(nominal)} y2={y(nominal)} stroke="#ff6b6b" strokeDasharray="4 3" strokeWidth={1} opacity={0.8} />
      <path d={d} fill="none" stroke="#5aa9ff" strokeWidth={2} strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={3.5} fill="#5aa9ff" stroke="#0e131a" strokeWidth={2} />
    </svg>
  );
}

// JES of the selected station (operations it holds in the simulated situation), with photos.
function StationJes({ stationId, scenarioId, line }) {
  const { data, error } = useFetch(() => api.jesStation(stationId, scenarioId), [stationId, scenarioId]);
  if (error) return null;
  if (!data) return <div className="hud-sub" style={{ marginTop: 10 }}>Chargement des JES…</div>;
  const ops = data.operations.filter((o) => !o.moved_out);
  const done = ops.filter((o) => o.jes).length;
  return (
    <div className="hud-jes">
      <div className="row between">
        <b>
          Fiches JES du poste · {done}/{ops.length} créées
        </b>
        <Link className="btn sm" to={`/jes?line=${line}&station=${stationId}${scenarioId ? `&scenario=${scenarioId}` : ""}`}>
          Registre JES
        </Link>
      </div>
      <div className="hud-jes-list">
        {ops.map((o) => (
          <Link
            key={`${o.origin_station}-${o.op_id}`}
            className={`hud-jes-item ${o.jes ? "" : "missing"}`}
            to={o.jes ? `/jes/${o.jes.id}` : `/jes?line=${line}&station=${stationId}${scenarioId ? `&scenario=${scenarioId}` : ""}`}
            title={o.title}
          >
            <span className="thumb">{o.jes?.cover_photo ? <img src={`/api/jes/photos/${o.jes.cover_photo}`} alt="" /> : "JES"}</span>
            <span className="txt">
              <b>JES {o.index}</b>
              {o.moved_from ? <em> · reçue de {o.moved_from}</em> : null}
              <span>{o.title}</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function Simulation3D() {
  const { meta, line: appLine } = useApp();
  const [params] = useSearchParams();
  const codes = meta.lines.map((l) => l.code);
  const urlLine = params.get("line");
  const urlView = params.get("view") === "ALL" ? "ALL" : urlLine;
  const [view, setView] = useLocalState("equiligne.sim3d.view", urlView || appLine || codes[0]);
  const [scen, setScen] = useState(() => {
    const out = {};
    if (urlLine && params.get("scenario")) out[urlLine] = params.get("scenario");
    codes.forEach((c) => {
      if (params.get(c)) out[c] = params.get(c);
    });
    return out;
  });
  const [opts, setOpts] = useLocalState("equiligne.sim3d.opts", DEFAULT_OPTS);
  const [speed, setSpeed] = useLocalState("equiligne.sim3d.speed", 5);
  const [quality, setQuality] = useLocalState("equiligne.sim3d.quality", "high");
  const [carColor, setCarColor] = useLocalState("equiligne.sim3d.carColor", "paint");
  const [labels, setLabels] = useLocalState("equiligne.sim3d.labels", true);
  const [playing, setPlaying] = useState(true);
  const [selected, setSelected] = useState(null);
  const [camCmd, setCamCmd] = useState(null);
  const [follow, setFollow] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [, setTick] = useState(0);
  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  const history = useRef({});

  useEffect(() => {
    if (urlView === "ALL") setView("ALL");
    else if (urlLine && codes.includes(urlLine)) setView(urlLine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlLine, urlView]);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const shown = view === "ALL" ? codes : codes.includes(view) ? [view] : [codes[0]];
  const scenKey = shown.map((c) => `${c}:${scen[c] || ""}`).join(",");
  const payloads = useFetch(() => Promise.all(shown.map((c) => api.sim3d(c, scen[c] || ""))), [scenKey]);
  const lists = useFetch(() => Promise.all(codes.map((c) => api.scenarios(c))), []);
  const scenariosOf = (code) => (lists.data ? lists.data[codes.indexOf(code)] || [] : []);

  const select = useCallback((line, index) => {
    setSelected(index === null || index === undefined ? null : { line, index });
  }, []);

  const lines = useMemo(() => {
    if (!payloads.data) return [];
    history.current = {};
    return payloads.data.map((d, i) => ({
      data: d,
      z: payloads.data.length > 1 ? (i === 0 ? -13 : 13) : 0,
      sim: new LineSim(d, {
        drift: opts.drift === null || opts.drift === undefined ? 0.1 * d.tdef : opts.drift,
        cv: opts.cv,
        seed: opts.seed,
        sequencing: opts.sequencing,
        usePeak: opts.usePeak,
      }),
      onSelect: (index) => select(d.line, index),
    }));
  }, [payloads.data, opts, select]);

  const groupHex = useMemo(() => {
    const out = {};
    const groups = payloads.data?.[0]?.groups || [];
    groups.forEach((g, i) => {
      out[g.code] = readCss(`--s${(i % 8) + 1}`, ["#257de0", "#f47230", "#00b894"][i % 3]);
    });
    return out;
  }, [payloads.data]);

  // HUD refresh + rolling cadence history
  useEffect(() => {
    const id = setInterval(() => {
      lines.forEach((l) => {
        const h = (history.current[l.data.line] ||= []);
        const s = l.sim.stats();
        if (playingRef.current && s.cycle > 0) {
          h.push(s.jphRolling);
          if (h.length > 90) h.shift();
        }
      });
      setTick((t) => t + 1);
    }, 400);
    return () => clearInterval(id);
  }, [lines]);

  // keyboard: space = play/pause, Esc = deselect
  useEffect(() => {
    const onKey = (e) => {
      if (e.target && ["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.code === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onDecline = useCallback(() => {
    setQuality((q) => {
      if (q === "high") {
        setDegraded(true);
        return "standard";
      }
      return q;
    });
  }, [setQuality]);

  const reset = () => {
    lines.forEach((l) => l.sim.reset());
    history.current = {};
    setTick((t) => t + 1);
  };

  const selLine = selected ? lines.find((l) => l.data.line === selected.line) : null;
  const selStats = selLine ? selLine.sim.stationStats(selected.index) : null;
  const o = { ...DEFAULT_OPTS, ...opts };
  const tdef0 = lines[0]?.data.tdef || 56;

  return (
    <div className="sim3d">
      <GLBoundary>
        {lines.length > 0 && (
          <Scene3D
            lines={lines}
            quality={quality}
            carColor={carColor}
            showLabels={labels}
            selected={selected}
            onSelect={select}
            playingRef={playingRef}
            speedRef={speedRef}
            camCmd={camCmd}
            follow={follow}
            groupHex={groupHex}
            onDecline={onDecline}
          />
        )}
      </GLBoundary>

      {(payloads.loading || !lines.length) && !payloads.error && (
        <div className="sim3d-loading">
          <Spinner /> Construction de la scène 3D…
        </div>
      )}
      {payloads.error && <div className="sim3d-loading">Erreur : {payloads.error.message}</div>}

      {/* ---------------------------------------------------------- top-left: controls */}
      <div className="hud hud-tl">
        <div className="hud-panel">
          <div className="row between" style={{ marginBottom: 8 }}>
            <div>
              <div className="hud-title">Simulation 3D de l'équilibrage</div>
              <div className="hud-sub">Ligne synchrone · plancher mobile bois H550 · caisses sans portes (habillage)</div>
            </div>
          </div>
          <Segmented
            value={view === "ALL" ? "ALL" : shown[0]}
            onChange={(v) => {
              setSelected(null);
              setFollow(null);
              setView(v);
            }}
            options={[...codes.map((c) => ({ value: c, label: c })), { value: "ALL", label: codes.join(" + ") }]}
          />
          {shown.map((c) => (
            <label key={c} className="hud-field">
              <span>Situation {c}</span>
              <select
                className="input"
                value={scen[c] || ""}
                onChange={(e) => {
                  setSelected(null);
                  setScen({ ...scen, [c]: e.target.value });
                }}
              >
                <option value="">S0 · État actuel (EQUINOX)</option>
                {scenariosOf(c)
                  .filter((s) => s.kind !== "baseline")
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          <div className="row" style={{ marginTop: 10, gap: 6 }}>
            <button className="btn primary sm" onClick={() => setPlaying(!playing)} title="Lecture / pause (espace)">
              {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? "Pause" : "Lecture"}
            </button>
            <button className="btn sm" onClick={reset} title="Recommencer la simulation">
              <RotateCcw size={14} />
            </button>
            <Segmented value={speed} onChange={setSpeed} options={SPEEDS.map((s) => ({ value: s, label: `×${s}` }))} />
          </div>
          <div className="row" style={{ marginTop: 8, gap: 6 }}>
            <Camera size={14} className="muted" />
            {[
              ["overview", "Ensemble"],
              ["side", "Profil"],
              ["low", "Rasante"],
              ["top", "Dessus"],
            ].map(([k, label]) => (
              <button
                key={k}
                className="btn sm"
                onClick={() => {
                  setFollow(null);
                  setCamCmd({ name: k, at: Date.now() });
                }}
              >
                {label}
              </button>
            ))}
            <button className={`btn sm ${follow ? "primary" : ""}`} onClick={() => setFollow(follow ? null : shown[0])} title="La caméra suit un véhicule">
              Suivre
            </button>
          </div>
          <div className="row" style={{ marginTop: 8, gap: 6 }}>
            <button className="btn sm" onClick={() => setShowSettings(!showSettings)}>
              <Settings2 size={14} /> Paramètres
            </button>
            <button
              className={`btn sm ${labels ? "" : "primary"}`}
              onClick={() => setLabels(!labels)}
              title="Indicateurs d'analyse (anneaux d'état, barres de progression, zones de glissement, bandeaux) ou vue réaliste seule"
            >
              {labels ? <Eye size={14} /> : <EyeOff size={14} />} {labels ? "Indicateurs" : "Vue réaliste"}
            </button>
          </div>
          {showSettings && (
            <div className="hud-settings">
              <label className="hud-field">
                <span>Zone de glissement D : {num(o.drift ?? 0.1 * tdef0, 1)} s</span>
                <input type="range" min={0} max={15} step={0.5} value={o.drift ?? 0.1 * tdef0} onChange={(e) => setOpts({ ...o, drift: Number(e.target.value) })} />
              </label>
              <label className="hud-field">
                <span>Variabilité des temps (CV) : {pct(o.cv, 0)}</span>
                <input type="range" min={0} max={0.25} step={0.01} value={o.cv} onChange={(e) => setOpts({ ...o, cv: Number(e.target.value) })} />
              </label>
              <div className="hud-field">
                <span>Séquencement des familles</span>
                <Segmented
                  value={o.sequencing}
                  onChange={(v) => setOpts({ ...o, sequencing: v })}
                  options={[
                    { value: "aleatoire", label: "Aléatoire" },
                    { value: "lisse", label: "Lissé" },
                  ]}
                />
              </div>
              <label className="check" style={{ marginTop: 6 }}>
                <input type="checkbox" checked={o.usePeak} onChange={(e) => setOpts({ ...o, usePeak: e.target.checked })} />
                Charges de pointe (pic VT)
              </label>
              <div className="hud-field">
                <span>Couleur des caisses</span>
                <Segmented
                  value={carColor}
                  onChange={setCarColor}
                  options={[
                    { value: "paint", label: "Teinte réelle" },
                    { value: "famille", label: "Groupe produit" },
                  ]}
                />
              </div>
              <div className="hud-field">
                <span>Qualité graphique</span>
                <Segmented
                  value={quality}
                  onChange={(q) => {
                    setDegraded(false);
                    setQuality(q);
                  }}
                  options={[
                    { value: "high", label: "Haute" },
                    { value: "standard", label: "Standard" },
                    { value: "low", label: "Économie" },
                  ]}
                />
              </div>
              <label className="hud-field">
                <span>Graine aléatoire</span>
                <input className="input" type="number" value={o.seed} onChange={(e) => setOpts({ ...o, seed: Number(e.target.value) || 1 })} />
              </label>
              <button className="btn sm" onClick={() => setOpts(DEFAULT_OPTS)}>
                Paramètres par défaut
              </button>
            </div>
          )}
          {degraded && <div className="hud-note">Qualité réduite automatiquement (fluidité insuffisante).</div>}
        </div>
      </div>

      {/* ---------------------------------------------------------- top-right: live KPIs */}
      <div className="hud hud-tr">
        {lines.filter((l) => !selected || lines.length < 2 || l.data.line === selected.line).map((l) => {
          const s = l.sim.stats();
          const k = l.data.kpis || {};
          return (
            <div className="hud-panel" key={l.data.line}>
              <div className="row between">
                <div>
                  <div className="hud-title">
                    {l.data.line} <span className="hud-sub">· {l.data.scenario?.code}</span>
                  </div>
                  <div className="hud-sub" style={{ maxWidth: 230 }}>
                    {l.data.scenario?.name}
                  </div>
                </div>
                <span className={`line-state ${s.stopped ? "stop" : "run"}`}>
                  <i className="dot-live" /> {s.stopped ? "ARRÊT" : "MARCHE"}
                </span>
              </div>
              <div className="kpi-live" style={{ marginTop: 10 }}>
                <div>
                  <div className="v">{num(s.jphRolling, 1)}</div>
                  <div className="l">véh/h (30 derniers cycles)</div>
                </div>
                <div>
                  <div className="v">{num(s.jphAverage, 1)}</div>
                  <div className="l">véh/h moyen · nominal {num(s.jphNominal, 0)}</div>
                </div>
                <div>
                  <div className="v">{num(s.carsOut, 0)}</div>
                  <div className="l">véhicules sortis</div>
                </div>
                <div>
                  <div className="v">{fmtClock(s.time)}</div>
                  <div className="l">temps simulé</div>
                </div>
                <div>
                  <div className="v" style={{ color: s.stops ? "#ff8a8a" : undefined }}>{num(s.stops, 0)}</div>
                  <div className="l">arrêts · {pct(s.stopShare, 1)} du temps</div>
                </div>
                <div>
                  <div className="v" style={{ color: s.drifting ? "#ffc75a" : undefined }}>{s.drifting}</div>
                  <div className="l">opérateurs en glissement</div>
                </div>
              </div>
              <Sparkline values={history.current[l.data.line] || []} nominal={s.jphNominal} />
              <div className="hud-sub" style={{ marginTop: 2 }}>
                {k.operators} opérateurs · rendement {pct(k.efficiency, 1)} · {k.overloaded} poste(s) en surcharge
                {s.culprit ? ` · arrêt dû à ${s.culprit}` : ""}
              </div>
            </div>
          );
        })}
      </div>

      {/* ---------------------------------------------------------- bottom-left: legend */}
      <div className="hud hud-bl">
        <div className="hud-panel hud-legend">
          <span>
            <i style={{ background: "#2bd14a" }} />
            Poste conforme
          </span>
          <span>
            <i style={{ background: "#fbb315" }} />
            Saturation &gt; 95 %
          </span>
          <span>
            <i style={{ background: "#ff4d4f" }} />
            Poste en surcharge
          </span>
          <span className="sep" />
          <span>
            <i className="sq" style={{ background: "#2bd14a" }} />
            Andon : marche
          </span>
          <span>
            <i className="sq" style={{ background: "#fbb315" }} />
            glissement
          </span>
          <span>
            <i className="sq" style={{ background: "#ff4d4f" }} />
            arrêt chaîne
          </span>
          <span className="sep" />
          {Object.entries(groupHex).map(([g, hex]) => (
            <span key={g}>
              <i className="sq" style={{ background: hex }} />
              Fiche {g}
            </span>
          ))}
          <span className="sep" />
          <span className="muted">Clic sur un opérateur, un panneau de poste ou un tableau JES bleu : détail du poste et ses JES · glisser : orbite · clic droit : déplacer · molette : zoom</span>
        </div>
      </div>

      {/* ---------------------------------------------------------- right: station inspector */}
      {selStats && (
        <div className="hud hud-station">
          <div className="hud-panel">
            <div className="row between">
              <div className="hud-title mono">{selStats.short}</div>
              <button className="btn sm" onClick={() => setSelected(null)} aria-label="Fermer">
                <X size={14} />
              </button>
            </div>
            <div className="hud-sub">{selStats.label}</div>
            <div className="hud-sub">
              {selLine.data.line} · zone {selStats.zone} · pas {selStats.pitch} · côté {SIDE_LABEL[selStats.side] || selStats.side} · {selStats.k} opérateur
              {selStats.k > 1 ? "s" : ""}
            </div>
            <div className="kpi-live" style={{ marginTop: 10 }}>
              <div>
                <div className="v">{num(selStats.ttm / Math.max(1, selStats.k), 1)} s</div>
                <div className="l">TTM / opérateur</div>
              </div>
              <div>
                <div className="v">{pct(selStats.saturation, 0)}</div>
                <div className="l">saturation (Tdef {num(selLine.data.tdef, 0)} s)</div>
              </div>
              <div>
                <div className="v">{num(selStats.peak / Math.max(1, selStats.k), 1)} s</div>
                <div className="l">pic VT / opérateur</div>
              </div>
              <div>
                <div className="v">{pct(selStats.utilization, 0)}</div>
                <div className="l">occupation simulée</div>
              </div>
              <div>
                <div className="v">{pct(selStats.driftRate, 0)}</div>
                <div className="l">véhicules avec glissement</div>
              </div>
              <div>
                <div className="v">{selStats.stopsCaused}</div>
                <div className="l">arrêts provoqués ({num(selStats.stopTimeCaused, 0)} s)</div>
              </div>
            </div>
            <div className="hud-live">
              <span className={`andon-chip ${selStats.andon}`}>{ANDON[selStats.andon]}</span>
              {selStats.state.mode === "work" ? (
                <span>
                  Travail en cours : {pct(selStats.state.progress, 0)}
                  {selStats.currentCar ? ` · véhicule n° ${selStats.currentCar.id + 1} (${selStats.currentCar.fam}${selStats.currentCar.attrs.DXD ? `, ${meta.values?.[selStats.currentCar.attrs.DXD] || selStats.currentCar.attrs.DXD}` : ""})` : ""}
                </span>
              ) : selStats.state.mode === "done" ? (
                <span>Opération terminée — retour en début de pas</span>
              ) : (
                <span>En attente du véhicule suivant</span>
              )}
            </div>
            <StationJes stationId={selStats.id} scenarioId={scen[selLine.data.line] || ""} line={selLine.data.line} />
            <div className="row" style={{ marginTop: 10, gap: 6 }}>
              <Link className="btn sm primary" to={`/postes/${selStats.id}`}>
                Fiche du poste
              </Link>
              {selStats.criticite && <span className="badge outline">{selStats.criticite}</span>}
              <span className={`badge ${selStats.status === "over" ? "over" : selStats.status === "warn" ? "warn" : "ok"}`}>
                {selStats.status === "over" ? "Surcharge" : selStats.status === "warn" ? "> 95 %" : "Conforme"}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
