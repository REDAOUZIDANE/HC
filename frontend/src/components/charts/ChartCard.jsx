import { useState } from "react";
import { BarChart3, Table2 } from "lucide-react";

// Card wrapping a chart with its legend and an equivalent table view.
export function Legend({ items }) {
  if (!items || !items.length) return null;
  return (
    <div className="legend" role="list">
      {items.map((it) => (
        <span className="legend-item" key={it.label} role="listitem">
          {it.type === "line" ? (
            <span className="legend-line" style={{ background: it.color }} />
          ) : it.type === "dash" ? (
            <span className="legend-dash" style={it.color ? { borderColor: it.color } : undefined} />
          ) : it.type === "icon" ? (
            it.icon
          ) : (
            <span className="swatch" style={{ background: it.color }} />
          )}
          {it.label}
        </span>
      ))}
    </div>
  );
}

export default function ChartCard({ title, sub, legend, table, actions, children, className = "" }) {
  const [view, setView] = useState("chart");
  return (
    <section className={`card ${className}`}>
      <div className="card-head">
        <div>
          <div className="card-title">{title}</div>
          {sub && <div className="card-sub">{sub}</div>}
        </div>
        <div className="row">
          {actions}
          {table && (
            <div className="segmented" aria-label="Vue">
              <button className={view === "chart" ? "on" : ""} onClick={() => setView("chart")} title="Graphique">
                <BarChart3 size={14} />
              </button>
              <button className={view === "table" ? "on" : ""} onClick={() => setView("table")} title="Tableau">
                <Table2 size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="card-body">
        {legend && view === "chart" && (
          <div style={{ marginBottom: 10 }}>
            <Legend items={legend} />
          </div>
        )}
        {view === "chart" || !table ? (
          children
        ) : (
          <div className="table-wrap" style={{ maxHeight: 420 }}>
            <table className="table">
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c.key} className={c.num ? "num" : ""}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {table.columns.map((c) => (
                      <td key={c.key} className={c.num ? "num" : ""}>
                        {c.render ? c.render(r) : r[c.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
