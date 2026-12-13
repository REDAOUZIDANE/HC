// Thin client for the Flask REST API (proxied on /api in development).
const BASE = "/api";
export const UNAUTHORIZED_EVENT = "equiligne:unauthorized";

async function request(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
    ...options,
  });
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    // session closed or expired: the login gate (lib/auth.jsx) shows the sign-in page again
    if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    const err = new Error((data && data.error) || `Erreur ${res.status}`);
    err.status = res.status;
    err.details = data && data.details;
    throw err;
  }
  return data;
}

const post = (path, payload) => request(path, { method: "POST", body: JSON.stringify(payload || {}) });

export const api = {
  me: () => request("/auth/me"),
  login: (username, password) => post("/auth/login", { username, password }),
  logout: () => post("/auth/logout", {}),
  meta: () => request("/meta"),
  lines: () => request("/lines"),
  line: (code) => request(`/lines/${code}`),
  layout: (code) => request(`/lines/${code}/layout`),
  synoptique: (code) => request(`/lines/${code}/synoptique`),
  stations: (line) => request(`/stations${line ? `?line=${line}` : ""}`),
  station: (id) => request(`/stations/${id}`),
  lockOperation: (id, user_lock) => request(`/operations/${id}`, { method: "PATCH", body: JSON.stringify({ user_lock }) }),
  balance: (line, params) => post("/balance", { line, params }),
  scenarios: (line) => request(`/scenarios${line ? `?line=${line}` : ""}`),
  scenario: (id) => request(`/scenarios/${id}`),
  saveScenario: (payload) => post("/scenarios", payload),
  updateScenario: (id, payload) => request(`/scenarios/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteScenario: (id) => request(`/scenarios/${id}`, { method: "DELETE" }),
  moveUnits: (id, unit_keys, to_station_id) => post(`/scenarios/${id}/move`, { unit_keys, to_station_id }),
  generateScenarios: (lines) => post("/scenarios/generate", { lines }),
  job: (id) => request(`/jobs/${id}`),
  simulate: (payload) => post("/simulate", payload),
  sim3d: (line, scenario) => request(`/sim3d?line=${line}${scenario ? `&scenario=${scenario}` : ""}`),
  unitc: (payload) => post("/academic/unitc", payload),
  curves: (payload) => post("/academic/curves", payload),
  multic: (payload) => post("/academic/multic", payload),
  taktSweep: (payload) => post("/analysis/takt", payload),
  latestAnalysis: (kind) => request(`/analysis/latest?kind=${kind}`),
  optimum: (payload) => post("/optimum", payload),
  jesSummary: (line) => request(`/jes/summary?line=${line}`),
  jesStation: (sid, scenario) => request(`/jes/station/${sid}${scenario ? `?scenario=${scenario}` : ""}`),
  jesGenerate: (payload) => post("/jes/generate", payload),
  jesApplyScenario: (line, scenario_id) => post("/jes/apply-scenario", { line, scenario_id }),
  jes: (id) => request(`/jes/${id}`),
  jesUpdate: (id, payload) => request(`/jes/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  jesRegenerate: (id) => post(`/jes/${id}/regenerate`, {}),
  jesDelete: (id) => request(`/jes/${id}`, { method: "DELETE" }),
  jesPrint: (q) => request(`/jes/print?${q}`),
  jesUploadPhoto: (id, file, slot, width, height) => {
    const fd = new FormData();
    fd.append("file", file);
    if (slot) fd.append("slot", slot);
    if (width) fd.append("width", String(width));
    if (height) fd.append("height", String(height));
    return request(`/jes/${id}/photos`, { method: "POST", body: fd });
  },
  jesDeletePhoto: (pid) => request(`/jes/photos/${pid}`, { method: "DELETE" }),
  // plant JES workbooks (one .xlsx per station): one file per request, processed as a background job
  jesImport: (file) => {
    const fd = new FormData();
    fd.append("files", file);
    return request("/jes/import", { method: "POST", body: fd });
  },
  imports: () => request("/imports"),
  importReference: () => post("/import/reference", {}),
  importFiles: (files, calibrate = true, mode = "merge") => {
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    fd.append("calibrate", String(calibrate));
    fd.append("mode", mode);
    return request("/import", { method: "POST", body: fd });
  },
  // full backup (database + JES photos): downloaded as a file, restored on another server
  backupUrl: () => `${BASE}/backup`,
  backupRestore: (file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request("/backup/restore", { method: "POST", body: fd });
  },
};

export async function waitJob(id, onProgress, intervalMs = 700) {
  for (;;) {
    const job = await api.job(id);
    onProgress && onProgress(job);
    if (job.status === "done") return job.result;
    if (job.status === "error") throw new Error(job.error || "Échec de la tâche");
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
