import { AlertOctagon, AlertTriangle, CheckCircle2, CircleSlash, Info, MinusCircle, XCircle } from "lucide-react";
import { STATUS } from "../lib/palette";

export function PageHeader({ title, sub, actions, children }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <div className="page-sub">{sub}</div>}
        {children}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, sub, actions, children, className = "", bodyClass = "", style }) {
  return (
    <section className={`card ${className}`} style={style}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <div className="card-title">{title}</div>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      <div className={`card-body ${bodyClass}`}>{children}</div>
    </section>
  );
}

// Stat tile: label · value · optional delta (direction × whether up is good) · foot.
export function StatTile({ label, value, unit, delta, deltaGoodWhen = "down", deltaUnit = "", deltaDigits = 1, foot, icon: Icon, title }) {
  let deltaEl = null;
  if (delta !== undefined && delta !== null && !Number.isNaN(delta)) {
    const flat = Math.abs(delta) < 1e-9;
    const good = flat ? null : deltaGoodWhen === "up" ? delta > 0 : delta < 0;
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "±";
    const txt = `${sign}${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: deltaDigits }).format(Math.abs(delta))}${deltaUnit}`;
    deltaEl = <span className={flat ? "delta-flat" : good ? "delta-good" : "delta-bad"}>{txt}</span>;
  }
  return (
    <div className="card stat" title={title}>
      <div className="stat-label">
        {Icon && <Icon size={14} />}
        {label}
      </div>
      <div className="stat-value">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      {(deltaEl || foot) && (
        <div className="stat-foot">
          {deltaEl}
          {foot}
        </div>
      )}
    </div>
  );
}

const STATUS_ICON = { ok: CheckCircle2, warn: AlertTriangle, over: AlertOctagon, closed: MinusCircle, off: CircleSlash };

export function StatusBadge({ status, label, compact = false }) {
  const st = STATUS[status] || STATUS.off;
  const Icon = STATUS_ICON[status] || Info;
  return (
    <span className={`badge ${st.cls}`} title={st.label}>
      <Icon size={12} />
      {!compact && (label || st.label)}
    </span>
  );
}

export function StatusIcon({ status, size = 14 }) {
  const Icon = STATUS_ICON[status] || Info;
  const st = STATUS[status] || STATUS.off;
  return <Icon size={size} color={st.color} aria-label={st.label} />;
}

export function Meter({ value, max = 1.2, tick = 1, status }) {
  const v = Math.max(0, Math.min(value ?? 0, max));
  const color = (STATUS[status] || STATUS.ok).color;
  return (
    <div className="meter" title={value !== null && value !== undefined ? `${(value * 100).toFixed(1)} %` : ""}>
      <span style={{ width: `${(v / max) * 100}%`, background: color }} />
      {tick && <i className="tick" style={{ left: `${(tick / max) * 100}%` }} />}
    </div>
  );
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Chargement" />;
}

export function Loading({ label = "Chargement…" }) {
  return (
    <div className="loading-block">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div className="callout bad">
      <XCircle size={16} />
      <div>
        <b>Erreur</b> — {error.message || String(error)}
      </div>
    </div>
  );
}

export function Callout({ kind = "info", icon: Icon = Info, children }) {
  return (
    <div className={`callout ${kind === "warn" ? "warn" : kind === "bad" ? "bad" : ""}`}>
      <Icon size={16} />
      <div>{children}</div>
    </div>
  );
}

export function Segmented({ value, onChange, options }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)} role="tab" aria-selected={value === o.value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs({ value, onChange, tabs }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} className={`tab ${value === t.value ? "on" : ""}`} onClick={() => onChange(t.value)} role="tab" aria-selected={value === t.value}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, style }) {
  return (
    <label className="field" style={style}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function JobProgress({ job, label }) {
  if (!job) return null;
  const p = Math.max(0, Math.min(1, job.progress || 0));
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row between small">
        <span className="row" style={{ gap: 8 }}>
          <Spinner /> {job.message || label || "Calcul en cours…"}
        </span>
        <span className="num muted">{Math.round(p * 100)} %</span>
      </div>
      <div className="progress">
        <span style={{ width: `${p * 100}%` }} />
      </div>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function KindBadge({ kind, subkind }) {
  const txt = subkind === "LIBRE" ? "LIBRE" : subkind === "SEP" ? "SEP" : kind;
  return <span className="kind">{txt}</span>;
}

export function SrBadge({ sr }) {
  if (!sr) return null;
  return <span className={`sr ${sr}`}>{sr}</span>;
}
