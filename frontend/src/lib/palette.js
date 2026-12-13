// Categorical slots (fixed order — colour follows the entity, never its rank) and status tokens.
export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];

// Product groups keep the same colour everywhere in the application.
const GROUP_SLOTS = {};
export function groupColor(code, groups) {
  if (!(code in GROUP_SLOTS)) {
    const idx = groups ? groups.findIndex((g) => g.code === code) : Object.keys(GROUP_SLOTS).length;
    GROUP_SLOTS[code] = SERIES[Math.max(0, idx) % SERIES.length];
  }
  return GROUP_SLOTS[code];
}
export const FIXED_COLOR = "var(--neutral-series)";

export const STATUS = {
  ok: { label: "Conforme", color: "var(--good)", cls: "ok" },
  warn: { label: "Saturation > 95 %", color: "var(--warning)", cls: "warn" },
  over: { label: "Surcharge", color: "var(--critical)", cls: "over" },
  closed: { label: "Poste fermé", color: "var(--neutral-series)", cls: "" },
  off: { label: "Hors effectif", color: "var(--neutral-series)", cls: "" },
};

export const SIDES = { D: "Droite", G: "Gauche", A: "Avant", R: "Arrière", I: "Intérieur" };
export const SIDE_ORDER = ["D", "A", "I", "G", "R"];

export function satStatus(sat) {
  if (sat === null || sat === undefined) return "off";
  if (sat > 1 + 1e-6) return "over";
  if (sat > 0.95) return "warn";
  return "ok";
}
