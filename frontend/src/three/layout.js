// Physical layout of a line in the 3D scene (metres).  The conveyor runs along +X,
// the right-hand side of the vehicle (côté D) is +Z.
export const PITCH = 6.5; // pitch length
export const FLOOR_HALF = 2.6; // half width of the moving floor (skillets)
export const WALK_IN = 2.65; // walkway inner edge
export const WALK_OUT = 4.35; // walkway outer edge
export const RACK_Z = 5.15; // line-side racks
export const CARRIER_H = 0.55; // H550: vehicle working height

export const OP_Z = { D: 1.5, G: -1.5, A: 0.55, R: -0.55, I: 0.28 };
export const SIGN = {
  D: { z: 3.45, x: 0, y: 3.05 },
  G: { z: -3.45, x: 0, y: 3.05 },
  A: { z: 0.9, x: 1.9, y: 3.7 },
  R: { z: -0.9, x: -1.9, y: 3.7 },
  I: { z: 0, x: 0, y: 4.35 },
};

export function lineGeometry(data) {
  const p0 = data.pitch_min;
  const p1 = data.pitch_max;
  const mid = (p0 + p1) / 2;
  const X = (q) => (q - mid) * PITCH; // q: continuous pitch coordinate
  return {
    p0,
    p1,
    span: p1 - p0 + 1,
    mid,
    X,
    xStart: X(p0 - 0.5),
    xEnd: X(p1 + 0.5),
    length: (p1 - p0 + 1) * PITCH,
  };
}

// Station anchor (sign + andon) in line-local coordinates.
export function stationAnchor(st, geo, slot = 0) {
  const s = SIGN[st.side] || SIGN.D;
  return { x: geo.X(st.pitch) + s.x + slot * 1.9, y: s.y, z: s.z };
}

export function readCss(name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
}
