import { Trash2, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Annotation, TOOLS } from "./marks";

// Full-screen editor of the annotations of one JES photo (circles, arrows, pictograms, numbers).
export default function Annotator({ photo, label, value, onChange, onClose }) {
  const [list, setList] = useState(() => (value || []).map((a) => ({ ...a })));
  const [tool, setTool] = useState("circle-ok");
  const [sel, setSel] = useState(null);
  const [draft, setDraft] = useState(null);
  const [history, setHistory] = useState([]);
  const svg = useRef(null);
  const drag = useRef(null);
  const W = photo.width || 1000;
  const H = photo.height || 750;

  const commit = (next) => {
    setHistory((h) => [...h.slice(-30), list]);
    setList(next);
  };

  const pt = (e) => {
    const r = svg.current.getBoundingClientRect();
    // the svg keeps the photo aspect (xMidYMid meet): compute the drawn box
    const scale = Math.min(r.width / W, r.height / H);
    const ox = r.left + (r.width - W * scale) / 2;
    const oy = r.top + (r.height - H * scale) / 2;
    return { x: Math.max(0, Math.min(1, (e.clientX - ox) / (W * scale))), y: Math.max(0, Math.min(1, (e.clientY - oy) / (H * scale))) };
  };

  useEffect(() => {
    const onKey = (e) => {
      if ((e.key === "Delete" || e.key === "Backspace") && sel !== null && document.activeElement?.tagName !== "INPUT") {
        commit(list.filter((_, i) => i !== sel));
        setSel(null);
      } else if (e.key === "Escape") onClose();
      else if ((e.ctrlKey || e.metaKey) && e.key === "z") undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const undo = () => {
    if (!history.length) return;
    setList(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    setSel(null);
  };

  const nextNumber = () => list.filter((a) => a.type === "number").reduce((m, a) => Math.max(m, a.n || 0), 0) + 1;

  const down = (e) => {
    if (e.button !== 0) return;
    const p = pt(e);
    if (tool === "select") {
      setSel(null);
      return;
    }
    if (tool.startsWith("circle")) {
      setDraft({ type: tool, x: p.x, y: p.y, r: 0.02, ry: 0.02, start: p });
    } else if (tool.startsWith("arrow")) {
      setDraft({ type: tool, x: p.x, y: p.y, x2: p.x, y2: p.y });
    } else {
      const a = { type: tool, x: p.x, y: p.y, s: tool === "number" ? 0.1 : 0.16 };
      if (tool === "number") a.n = nextNumber();
      commit([...list, a]);
      setSel(list.length);
    }
    svg.current.setPointerCapture?.(e.pointerId);
  };

  const move = (e) => {
    const p = pt(e);
    if (drag.current) {
      const { i, from, orig } = drag.current;
      const dx = p.x - from.x;
      const dy = p.y - from.y;
      setList((l) =>
        l.map((a, k) =>
          k !== i ? a : { ...a, x: orig.x + dx, y: orig.y + dy, ...(a.x2 !== undefined ? { x2: orig.x2 + dx, y2: orig.y2 + dy } : {}) },
        ),
      );
      return;
    }
    if (!draft) return;
    if (draft.type.startsWith("circle")) {
      const rx = Math.max(0.015, Math.abs(p.x - draft.start.x));
      const ry = Math.max(0.015, (Math.abs(p.y - draft.start.y) * H) / W);
      setDraft({ ...draft, r: e.shiftKey ? Math.max(rx, ry) : rx, ry: e.shiftKey ? Math.max(rx, ry) : ry });
    } else {
      setDraft({ ...draft, x2: p.x, y2: p.y });
    }
  };

  const up = () => {
    if (drag.current) {
      const moved = drag.current;
      drag.current = null;
      setHistory((h) => [...h.slice(-30), moved.before]);
      return;
    }
    if (!draft) return;
    const { start, ...a } = draft;
    const tiny = a.type.startsWith("arrow") && Math.hypot(a.x2 - a.x, (a.y2 - a.y) * (H / W)) < 0.02;
    if (!tiny) {
      commit([...list, a]);
      setSel(list.length);
    }
    setDraft(null);
  };

  const startDrag = (i) => (e) => {
    if (tool !== "select") return;
    e.stopPropagation();
    setSel(i);
    drag.current = { i, from: pt(e), orig: { ...list[i] }, before: list };
    svg.current.setPointerCapture?.(e.pointerId);
  };

  const selA = sel !== null ? list[sel] : null;
  const setSize = (v) => {
    setList((l) =>
      l.map((a, k) => {
        if (k !== sel) return a;
        if (a.type.startsWith("circle")) {
          const ratio = (a.ry ?? a.r) / (a.r || 1e-6);
          return { ...a, r: v, ry: v * ratio };
        }
        return { ...a, s: v };
      }),
    );
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Annoter ${label}`}>
      <div className="annotator">
        <div className="annotator-head">
          <div>
            <div className="card-title">Annoter la photo — {label}</div>
            <div className="card-sub">Cercle et flèche : cliquer-glisser (Maj : cercle parfait) · pictogrammes : clic · Suppr : effacer la sélection · Ctrl+Z : annuler</div>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Fermer">
            <X size={18} />
          </button>
        </div>
        <div className="annotator-body">
          <div className="annotator-tools" role="toolbar">
            {TOOLS.map((t) => (
              <button key={t.value} className={`tool ${tool === t.value ? "on" : ""}`} onClick={() => setTool(t.value)} title={t.label} aria-pressed={tool === t.value}>
                <svg viewBox="0 0 100 100" width={26} height={26}>
                  {t.value === "select" ? (
                    <path d="M28 18 L28 82 L44 66 L56 88 L66 83 L54 61 L76 61 Z" fill="currentColor" />
                  ) : (
                    <Annotation
                      a={
                        t.value.startsWith("circle")
                          ? { type: t.value, x: 0.5, y: 0.5, r: 0.34 }
                          : t.value.startsWith("arrow")
                            ? { type: t.value, x: 0.15, y: 0.85, x2: 0.85, y2: 0.15 }
                            : { type: t.value, x: 0.5, y: 0.5, s: 0.84, n: 1 }
                      }
                      W={100}
                      H={100}
                    />
                  )}
                </svg>
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          <div className="annotator-stage">
            <svg
              ref={svg}
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="xMidYMid meet"
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              style={{ cursor: tool === "select" ? "default" : "crosshair", touchAction: "none" }}
            >
              <image href={photo.url} x={0} y={0} width={W} height={H} />
              {list.map((a, i) => (
                <Annotation key={i} a={a} W={W} H={H} selected={sel === i} onPointerDown={startDrag(i)} />
              ))}
              {draft && <Annotation a={draft} W={W} H={H} />}
            </svg>
          </div>
        </div>
        <div className="annotator-foot">
          <div className="row">
            <button className="btn sm" onClick={undo} disabled={!history.length}>
              <Undo2 size={14} /> Défaire
            </button>
            <button
              className="btn sm"
              disabled={sel === null}
              onClick={() => {
                commit(list.filter((_, i) => i !== sel));
                setSel(null);
              }}
            >
              <Trash2 size={14} /> Supprimer la sélection
            </button>
            {selA && !selA.type.startsWith("arrow") && (
              <label className="row small" style={{ gap: 8 }}>
                Taille
                <input
                  type="range"
                  min={0.03}
                  max={selA.type.startsWith("circle") ? 0.6 : 0.4}
                  step={0.005}
                  value={selA.type.startsWith("circle") ? selA.r : selA.s || 0.14}
                  onChange={(e) => setSize(Number(e.target.value))}
                />
              </label>
            )}
            {selA?.type === "number" && (
              <label className="row small" style={{ gap: 8 }}>
                N°
                <input
                  className="input"
                  style={{ width: 64, height: 28 }}
                  type="number"
                  min={1}
                  max={99}
                  value={selA.n || 1}
                  onChange={(e) => setList((l) => l.map((a, k) => (k === sel ? { ...a, n: Number(e.target.value) || 1 } : a)))}
                />
              </label>
            )}
            <button
              className="btn sm ghost"
              disabled={!list.length}
              onClick={() => {
                commit([]);
                setSel(null);
              }}
            >
              Tout effacer
            </button>
          </div>
          <div className="row">
            <button className="btn" onClick={onClose}>
              Annuler
            </button>
            <button
              className="btn primary"
              onClick={() => {
                onChange(list);
                onClose();
              }}
            >
              Appliquer les annotations
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
