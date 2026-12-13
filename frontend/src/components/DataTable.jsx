import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { useMemo, useState } from "react";

// Sortable / searchable / paginated table.
// columns: [{ key, label, render?(row), sort?(row), num?, title?, width? }]
export default function DataTable({
  rows,
  columns,
  onRowClick,
  rowClass,
  pageSize = 0,
  initialSort,
  searchKeys,
  searchPlaceholder = "Rechercher…",
  tools,
  maxHeight,
  emptyText = "Aucune donnée",
}) {
  const [sort, setSort] = useState(initialSort || null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    if (!searchKeys || !query.trim()) return rows;
    const q = query.trim().toLowerCase();
    return rows.filter((r) => searchKeys.some((k) => String(typeof k === "function" ? k(r) : r[k] ?? "").toLowerCase().includes(q)));
  }, [rows, query, searchKeys]);

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return filtered;
    const get = col.sort || ((r) => r[col.key]);
    const out = [...filtered].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      return va > vb ? 1 : -1;
    });
    return sort.dir === "desc" ? out.reverse() : out;
  }, [filtered, sort, columns]);

  const pages = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const current = Math.min(page, pages - 1);
  const visible = pageSize ? sorted.slice(current * pageSize, (current + 1) * pageSize) : sorted;

  const toggle = (key) => {
    setPage(0);
    setSort((s) => (s && s.key === key ? (s.dir === "asc" ? { key, dir: "desc" } : null) : { key, dir: "asc" }));
  };

  return (
    <div>
      {(searchKeys || tools) && (
        <div className="table-tools">
          {searchKeys && (
            <div className="row" style={{ gap: 6, position: "relative" }}>
              <Search size={14} style={{ position: "absolute", left: 9, color: "var(--text-3)" }} />
              <input
                className="input"
                style={{ paddingLeft: 28, width: 240 }}
                value={query}
                placeholder={searchPlaceholder}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </div>
          )}
          {tools}
          <span className="muted small" style={{ marginLeft: "auto" }}>
            {sorted.length} ligne{sorted.length > 1 ? "s" : ""}
          </span>
        </div>
      )}
      <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
        <table className="table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={`${c.num ? "num" : ""} ${c.nosort ? "" : "sortable"}`}
                  style={c.width ? { width: c.width } : undefined}
                  title={c.title}
                  onClick={c.nosort ? undefined : () => toggle(c.key)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    {c.label}
                    {sort && sort.key === c.key && (sort.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={columns.length} className="muted" style={{ textAlign: "center", padding: 24 }}>
                  {emptyText}
                </td>
              </tr>
            )}
            {visible.map((r, i) => (
              <tr
                key={r.id ?? r.key ?? i}
                className={`${onRowClick ? "clickable" : ""} ${rowClass ? rowClass(r) || "" : ""}`}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
              >
                {columns.map((c) => (
                  <td key={c.key} className={c.num ? "num" : ""}>
                    {c.render ? c.render(r) : r[c.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pageSize > 0 && pages > 1 && (
        <div className="pager">
          <button className="btn sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Précédent
          </button>
          <span>
            Page {current + 1} / {pages}
          </span>
          <button className="btn sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Suivant
          </button>
        </div>
      )}
    </div>
  );
}
