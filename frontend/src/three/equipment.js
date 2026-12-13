import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { FLOOR_HALF, PITCH, RACK_Z } from "./layout";

// Line-side equipment from the layout referential (kit carts, flow racks, VEA screwdriver
// stations, mobile racks, quality booths).  Everything is merged into two meshes per line
// (painted parts with vertex colours + emissive screens/lights) to keep draw calls low.

// Colours taken from the KE4 line photos: white tube structures with black joints, grey
// rolling cabinets, brown / red KLT bins, blue carts, red screwdriver controllers.
const C = {
  frame: "#e4e7ea",
  frameYellow: "#d9a21b",
  frameGreen: "#2f5fae",
  shelf: "#a9b0b8",
  binBlue: "#2a5cb8",
  binOrange: "#7b3f2c",
  binGreen: "#a8342a",
  binGrey: "#5d544c",
  dark: "#141619",
  cabinet: "#9aa1a9",
  tool: "#2b2f35",
  joint: "#121212",
  greyCab: "#8e959d",
  greyCabDark: "#6e757d",
  ctrlRed: "#c4161c",
};

function colored(geom, hex, matrix) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  if (matrix) g.applyMatrix4(matrix);
  const col = new THREE.Color(hex);
  const n = g.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}

const M = (x, y, z, ry = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r, h, seg = 14) => new THREE.CylinderGeometry(r, r, h, seg);

// Each builder returns { solid: [geom], glow: [geom] } in item-local coordinates:
// x along the line, y up, z pointing away from the conveyor (outwards).
function greyTrolley() {
  // large grey metal kit trolley on castors (as along the KE4 lines)
  const solid = [];
  solid.push(colored(box(1.25, 1.35, 0.85), C.greyCab, M(0, 0.86, 0)));
  for (const x of [-0.31, 0.31]) solid.push(colored(box(0.56, 1.15, 0.02), C.greyCabDark, M(x, 0.86, -0.435)));
  solid.push(colored(box(1.29, 0.05, 0.89), C.greyCabDark, M(0, 1.55, 0)));
  solid.push(colored(box(0.05, 0.05, 0.6), C.dark, M(0.66, 1.25, 0)));
  for (const [x, z] of [[-0.52, -0.33], [0.52, -0.33], [-0.52, 0.33], [0.52, 0.33]]) {
    solid.push(colored(box(0.08, 0.1, 0.08), C.dark, M(x, 0.15, z)));
    solid.push(colored(cyl(0.06, 0.05, 12), C.dark, M(x, 0.06, z).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))));
  }
  return { solid, glow: [] };
}

function kitCart(binColor = C.binBlue, frame = C.frame) {
  const solid = [];
  solid.push(colored(box(1.3, 0.06, 0.72), frame, M(0, 0.2, 0)));
  for (const [x, z] of [[-0.62, -0.33], [0.62, -0.33], [-0.62, 0.33], [0.62, 0.33]]) {
    solid.push(colored(box(0.045, 1.05, 0.045), frame, M(x, 0.72, z)));
    solid.push(colored(cyl(0.05, 0.1, 10), C.dark, M(x, 0.06, z).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))));
  }
  for (const y of [0.5, 0.82, 1.14]) {
    solid.push(colored(box(1.3, 0.03, 0.72), C.shelf, M(0, y, 0)));
    for (const x of [-0.42, 0, 0.42]) solid.push(colored(box(0.36, 0.17, 0.56), binColor, M(x, y + 0.1, 0)));
  }
  // handle
  solid.push(colored(box(0.04, 0.04, 0.6), C.dark, M(-0.7, 1.05, 0)));
  return { solid, glow: [] };
}

function flowRack(frame = C.frame, bin = C.binOrange) {
  const solid = [];
  for (const [x, z] of [[-0.78, -0.38], [0.78, -0.38], [-0.78, 0.38], [0.78, 0.38]]) {
    solid.push(colored(cyl(0.028, 1.95, 10), frame, M(x, 0.975, z)));
    for (const y of [0.55, 0.98, 1.41, 1.9]) solid.push(colored(box(0.07, 0.07, 0.07), C.joint, M(x, y, z)));
    solid.push(colored(cyl(0.05, 0.05, 10), C.dark, M(x, 0.03, z)));
  }
  for (const y of [0.55, 0.98, 1.41]) {
    // slightly inclined shelves (gravity flow towards the line)
    const tilt = new THREE.Matrix4().makeRotationX(0.12);
    solid.push(colored(box(1.6, 0.03, 0.8), C.shelf, M(0, y, 0).multiply(tilt)));
    for (const x of [-0.58, -0.19, 0.19, 0.58]) solid.push(colored(box(0.34, 0.2, 0.62), bin, M(x, y + 0.12, 0).multiply(tilt)));
  }
  solid.push(colored(box(1.62, 0.18, 0.04), "#f2c230", M(0, 1.86, -0.4))); // label strip
  return { solid, glow: [] };
}

function veaStation(towardLine) {
  // post + jib arm towards the line, balancer, hanging screwdriver, controller with screen
  const solid = [];
  const glow = [];
  solid.push(colored(cyl(0.06, 2.7, 12), C.frame, M(0, 1.35, 0)));
  solid.push(colored(box(0.1, 0.1, towardLine), C.frame, M(0, 2.6, -towardLine / 2)));
  solid.push(colored(box(0.12, 0.12, 0.12), C.joint, M(0, 2.6, 0)));
  solid.push(colored(box(0.16, 0.22, 0.16), "#e7e9ec", M(0, 2.42, -towardLine + 0.1)));
  solid.push(colored(box(0.012, 0.75, 0.012), C.dark, M(0, 1.95, -towardLine + 0.1)));
  solid.push(colored(cyl(0.05, 0.34, 12), C.tool, M(0, 1.42, -towardLine + 0.1)));
  solid.push(colored(cyl(0.022, 0.12, 10), "#9aa3ad", M(0, 1.2, -towardLine + 0.1)));
  // screwdriver controller: grey cabinet with the red controller front
  solid.push(colored(box(0.56, 0.74, 0.34), "#d9dde1", M(0.45, 1.25, 0.05)));
  solid.push(colored(box(0.24, 0.42, 0.06), C.ctrlRed, M(0.45, 1.27, -0.14)));
  glow.push(colored(box(0.14, 0.08, 0.01), "#59c7ff", M(0.45, 1.38, -0.175)));
  glow.push(colored(box(0.04, 0.04, 0.01), "#2bff6a", M(0.53, 1.12, -0.175)));
  return { solid, glow };
}

function controlDesk() {
  const solid = [];
  const glow = [];
  solid.push(colored(box(1.0, 0.06, 0.62), "#d3d7dc", M(0, 0.95, 0)));
  for (const [x, z] of [[-0.45, -0.26], [0.45, -0.26], [-0.45, 0.26], [0.45, 0.26]]) solid.push(colored(box(0.05, 0.95, 0.05), C.frame, M(x, 0.475, z)));
  solid.push(colored(box(0.5, 0.34, 0.04), C.dark, M(0, 1.25, 0.12)));
  glow.push(colored(box(0.44, 0.28, 0.01), "#8fd3ff", M(0, 1.25, 0.095)));
  return { solid, glow };
}

function qualityBooth(len = 3.4) {
  // PQG / MCV: portal with inspection light bars
  const solid = [];
  const glow = [];
  for (const x of [-len / 2, len / 2]) {
    solid.push(colored(box(0.12, 2.6, 0.12), "#d6dbe1", M(x, 1.3, 0)));
    glow.push(colored(box(0.05, 2.2, 0.05), "#ffffff", M(x + (x < 0 ? 0.09 : -0.09), 1.35, 0)));
  }
  solid.push(colored(box(len + 0.12, 0.12, 0.12), "#d6dbe1", M(0, 2.62, 0)));
  glow.push(colored(box(len - 0.2, 0.05, 0.05), "#ffffff", M(0, 2.52, 0)));
  solid.push(colored(box(0.8, 1.0, 0.5), C.cabinet, M(len / 2 + 0.7, 0.5, 0)));
  glow.push(colored(box(0.5, 0.3, 0.01), "#ffd84d", M(len / 2 + 0.7, 0.8, -0.255)));
  return { solid, glow };
}

function builderFor(type) {
  switch (type) {
    case "kit":
      return () => greyTrolley();
    case "servante":
      return () => flowRack(C.frame, C.binOrange);
    case "servant_fixe":
      return () => flowRack(C.frameYellow, C.binGrey);
    case "servant_vea":
      return () => veaStation(RACK_Z - FLOOR_HALF - 0.1);
    case "servant_mobile":
      return () => kitCart(C.binBlue, C.frameGreen);
    case "pqg":
      return () => qualityBooth();
    case "controle":
    default:
      return () => controlDesk();
  }
}

// equipment: { "<pitch>": [{ type, side }] }, extra: [{ pitch, side, type }]
export function buildEquipment(geo, equipment, extra = []) {
  const items = [];
  Object.entries(equipment || {}).forEach(([p, list]) => (list || []).forEach((e) => items.push({ pitch: Number(p), side: e.side || "D", type: e.type })));
  extra.forEach((e) => items.push(e));
  // spread items sharing a pitch and side
  const groups = {};
  items.forEach((it) => {
    const s = it.side === "G" || it.side === "R" ? "G" : "D";
    (groups[`${it.pitch}:${s}`] ||= []).push({ ...it, s });
  });
  const solid = [];
  const glow = [];
  Object.values(groups).forEach((list) => {
    list.forEach((it, i) => {
      const sign = it.s === "G" ? -1 : 1;
      const spread = (i - (list.length - 1) / 2) * 2.15;
      const x = geo.X(it.pitch) + spread;
      const isBooth = it.type === "pqg";
      const z = isBooth ? sign * (FLOOR_HALF + 0.9) : sign * RACK_Z;
      // local +z points outwards; for the G side rotate by π so that "towards the line" stays −z
      const m = M(x, 0, z, sign === 1 ? 0 : Math.PI);
      const parts = builderFor(it.type)();
      parts.solid.forEach((g) => solid.push(g.applyMatrix4(m)));
      parts.glow.forEach((g) => glow.push(g.applyMatrix4(m)));
    });
  });
  return {
    solid: solid.length ? mergeGeometries(solid) : null,
    glow: glow.length ? mergeGeometries(glow) : null,
    count: items.length,
  };
}

// ---------------------------------------------------------------- overhead equipment per station
function between(a, b, r, hex) {
  // cylinder from point a to point b
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = cyl(r, len, 10);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  const m = new THREE.Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return colored(g, hex, m);
}

let hoseCache = null;
function spiralHose() {
  if (hoseCache) return hoseCache;
  class Helix extends THREE.Curve {
    getPoint(t, target = new THREE.Vector3()) {
      const turns = 14;
      const a = t * turns * Math.PI * 2;
      const r = 0.075 * (0.55 + 0.45 * Math.sin(t * Math.PI));
      return target.set(Math.cos(a) * r, -t * 2.7, Math.sin(a) * r);
    }
  }
  hoseCache = new THREE.TubeGeometry(new Helix(), 140, 0.013, 4, false);
  return hoseCache;
}

const SIDE_SIGN = { D: 1, A: 1, I: 1, G: -1, R: -1 };

// Tool support arms (white tubes, black joints, foam-wrapped tool basket), blue spiral air hoses,
// screwdriver controllers on the structure posts and hanging monitors.
export function buildOverhead(geo, stations) {
  const solid = [];
  const glow = [];
  const used = {};
  stations.forEach((st) => {
    if (!st.k) return;
    const sgn = SIDE_SIGN[st.side] ?? 1;
    const key = `${st.pitch}:${sgn}`;
    const slot = used[key] || 0;
    used[key] = slot + 1;
    const front = st.side === "A" ? 1 : st.side === "R" ? -1 : 0;
    const x = geo.X(st.pitch) + (front ? front * 2.55 : 1.4 - slot * 1.9);
    const z = front ? sgn * 0.95 : sgn * 2.15;
    const zIn = front ? z : sgn * 1.45;
    const top = 5.3;
    solid.push(between([x, top, z], [x, 2.7, z], 0.035, C.frame));
    solid.push(colored(box(0.1, 0.1, 0.1), C.joint, M(x, 2.7, z)));
    solid.push(colored(box(0.1, 0.12, 0.1), C.joint, M(x, 4.2, z)));
    solid.push(between([x, 2.7, z], [x + 0.25, 1.95, zIn], 0.03, C.frame));
    solid.push(between([x, 3.4, z], [x + 0.25, 1.95, zIn], 0.022, C.frame));
    solid.push(colored(box(0.1, 0.1, 0.1), C.joint, M(x + 0.25, 1.95, zIn)));
    // tool basket wrapped in white foam
    solid.push(colored(box(0.62, 0.3, 0.42), "#f1f0ea", M(x + 0.25, 1.68, zIn)));
    solid.push(colored(box(0.64, 0.05, 0.44), "#c9c4b6", M(x + 0.25, 1.55, zIn)));
    // balancer + hanging tool
    solid.push(colored(cyl(0.05, 0.22, 10), "#d0d4d8", M(x - 0.3, 4.95, z)));
    solid.push(colored(box(0.012, 2.3, 0.012), C.dark, M(x - 0.3, 3.7, z)));
    solid.push(colored(cyl(0.045, 0.3, 10), C.tool, M(x - 0.3, 2.4, z)));
    // blue spiral air hose
    const hose = colored(spiralHose(), "#2f86d6", M(x + 0.45, top - 0.1, z));
    solid.push(hose);
  });
  // controllers on the posts (one per two pitches, alternating sides) and monitors
  for (let p = geo.p0, i = 0; p <= geo.p1 + 1; p += 2, i++) {
    const x = geo.X(p - 0.5);
    for (const sgn of [-1, 1]) {
      if ((i + (sgn > 0 ? 0 : 1)) % 2) continue;
      const z = sgn * 4.4;
      solid.push(colored(box(0.62, 0.82, 0.36), "#c8cdd2", M(x + 0.45, 2.45, z)));
      solid.push(colored(box(0.26, 0.4, 0.06), C.ctrlRed, M(x + 0.45, 2.5, z - sgn * 0.2)));
      solid.push(colored(box(0.2, 0.1, 0.012), "#0d0f12", M(x + 0.45, 2.6, z - sgn * 0.235)));
      glow.push(colored(box(0.16, 0.06, 0.006), "#62c8ff", M(x + 0.45, 2.6, z - sgn * 0.243)));
    }
    if (i % 2 === 0) {
      const sgn = i % 4 === 0 ? 1 : -1;
      const z = sgn * 3.0;
      solid.push(colored(box(1.0, 0.6, 0.07), "#0e0f11", M(x + 1.2, 3.35, z)));
      solid.push(colored(box(0.03, 1.9, 0.03), C.dark, M(x + 1.2, 4.6, z)));
      glow.push(colored(box(0.92, 0.52, 0.01), "#1d3f6e", M(x + 1.2, 3.35, z - sgn * 0.04)));
    }
  }
  return {
    solid: solid.length ? mergeGeometries(solid) : null,
    glow: glow.length ? mergeGeometries(glow) : null,
  };
}

// JES display boards (one per station, at the pitch entrance on the walkway edge).
// Each board has the same number of triangles so that a picked face gives the station.
export const JES_BOARD_TRIS = 7 * 12;
export function buildJesBoards(geo, stations) {
  const parts = [];
  const items = [];
  const used = {};
  stations.forEach((st, si) => {
    if (!st.k) return;
    const sgn = SIDE_SIGN[st.side] ?? 1;
    const key = `${st.pitch}:${sgn}`;
    const slot = used[key] || 0;
    used[key] = slot + 1;
    const x = geo.X(st.pitch - 0.5) + 1.0 + slot * 1.25;
    const z = sgn * 4.15;
    const m = M(x, 0, z, sgn === 1 ? 0 : Math.PI); // local -z faces the line
    const list = [
      colored(box(1.0, 0.72, 0.04), "#1f5fa6", M(0, 1.45, 0)),
      colored(box(1.0, 0.12, 0.05), "#f2c100", M(0, 1.86, 0)),
      colored(box(0.25, 0.35, 0.01), "#fbfbf8", M(-0.31, 1.43, -0.026)),
      colored(box(0.25, 0.35, 0.01), "#fbfbf8", M(0, 1.43, -0.026)),
      colored(box(0.25, 0.35, 0.01), "#fbfbf8", M(0.31, 1.43, -0.026)),
      colored(box(0.04, 1.1, 0.04), "#7d848c", M(-0.42, 0.55, 0)),
      colored(box(0.04, 1.1, 0.04), "#7d848c", M(0.42, 0.55, 0)),
    ];
    list.forEach((g) => parts.push(g.applyMatrix4(m)));
    items.push(si);
  });
  return { geometry: parts.length ? mergeGeometries(parts) : null, items };
}

export { PITCH };
