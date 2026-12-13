// French number formatting helpers.
const nf = (d) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
const cache = {};
const fmt = (d) => (cache[d] ||= nf(d));

export function num(v, d = 1) {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return fmt(d).format(v);
}
export function int(v) {
  return num(v, 0);
}
export function sec(v, d = 1) {
  return v === null || v === undefined ? "—" : `${num(v, d)} s`;
}
export function pct(v, d = 1) {
  return v === null || v === undefined ? "—" : `${num(v * 100, d)} %`;
}
export function signed(v, d = 1, unit = "") {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const s = v > 0 ? "+" : v < 0 ? "−" : "±";
  return `${s}${fmt(d).format(Math.abs(v))}${unit}`;
}
export function compact(v) {
  if (v === null || v === undefined) return "—";
  const a = Math.abs(v);
  if (a >= 1e6) return `${num(v / 1e6, 1)} M`;
  if (a >= 1e4) return `${num(v / 1e3, 1)} k`;
  return int(v);
}
export function money(v, currency = "€") {
  if (v === null || v === undefined) return "—";
  return `${num(v, 2)} ${currency}`;
}
export function date(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  } catch {
    return iso;
  }
}
// "Nice" axis ticks
export function niceTicks(max, count = 5) {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const ticks = [];
  for (let t = 0; t <= max + step * 0.001; t += step) ticks.push(+t.toFixed(10));
  if (ticks[ticks.length - 1] < max) ticks.push(+(ticks[ticks.length - 1] + step).toFixed(10));
  return ticks;
}
