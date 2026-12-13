import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// ---------------------------------------------------------------- vehicle body (stylised compact car)
// Side silhouettes in the X/Y plane (front towards +X), extruded across the width and smoothed.
// Painted lower body + tinted greenhouse + roof panel: the trim lines (HC) carry painted bodies
// on H550 carriers, without wheels.
function lowerBodyShape() {
  const s = new THREE.Shape();
  s.moveTo(2.04, 0.2);
  s.quadraticCurveTo(2.17, 0.25, 2.14, 0.45);
  s.lineTo(2.1, 0.6);
  s.quadraticCurveTo(2.06, 0.73, 1.86, 0.77);
  s.lineTo(1.05, 0.9);
  s.lineTo(-1.6, 0.97);
  s.quadraticCurveTo(-1.95, 0.99, -2.06, 0.9);
  s.lineTo(-2.1, 0.56);
  s.quadraticCurveTo(-2.13, 0.25, -1.98, 0.2);
  s.lineTo(-1.76, 0.2);
  s.absarc(-1.34, 0.22, 0.4, Math.PI, 0, true);
  s.lineTo(0.92, 0.2);
  s.absarc(1.33, 0.22, 0.4, Math.PI, 0, true);
  s.lineTo(2.04, 0.2);
  return s;
}

function greenhouseShape() {
  const s = new THREE.Shape();
  s.moveTo(1.08, 0.88);
  s.quadraticCurveTo(0.74, 1.06, 0.38, 1.36);
  s.quadraticCurveTo(0.22, 1.45, -0.06, 1.45);
  s.lineTo(-1.06, 1.44);
  s.quadraticCurveTo(-1.44, 1.43, -1.68, 1.22);
  s.quadraticCurveTo(-1.88, 1.05, -1.95, 0.96);
  s.lineTo(1.08, 0.88);
  return s;
}

function smoothExtrude(shape, depth, bevel, curveSegments = 20) {
  let g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: 4,
    curveSegments,
    steps: 1,
  });
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g, 1e-4);
  g.computeVertexNormals();
  g.translate(0, 0, -depth / 2);
  return g;
}

let carGeoms = null;
export function getCarGeometries() {
  if (carGeoms) return carGeoms;
  const body = mergeGeometries([
    smoothExtrude(lowerBodyShape(), 1.6, 0.07),
    // roof panel
    smoothExtrude(
      (() => {
        const r = new THREE.Shape();
        r.moveTo(0.3, 1.41);
        r.quadraticCurveTo(0.18, 1.47, -0.06, 1.475);
        r.lineTo(-1.08, 1.465);
        r.quadraticCurveTo(-1.28, 1.46, -1.36, 1.43);
        r.lineTo(0.3, 1.41);
        return r;
      })(),
      1.34,
      0.035,
      12,
    ),
  ]);
  const glass = smoothExtrude(greenhouseShape(), 1.42, 0.03, 16);
  // dark lower cladding between the wheel arches
  const sill = new THREE.BoxGeometry(1.9, 0.12, 1.66).translate(0, 0.27, 0);
  // lamps: front LED strips, rear lights
  const headlights = mergeGeometries([new THREE.BoxGeometry(0.05, 0.07, 0.44).translate(2.11, 0.66, 0.5), new THREE.BoxGeometry(0.05, 0.07, 0.44).translate(2.11, 0.66, -0.5)]);
  const taillights = mergeGeometries([new THREE.BoxGeometry(0.05, 0.09, 0.38).translate(-2.1, 0.88, 0.54), new THREE.BoxGeometry(0.05, 0.09, 0.38).translate(-2.1, 0.88, -0.54)]);
  // carrier (skillet stand, H550) and pallet
  const pallet = new THREE.BoxGeometry(5.7, 0.07, 2.55).translate(0, 0.035, 0);
  const stand = mergeGeometries([
    new THREE.BoxGeometry(0.2, 0.47, 1.36).translate(1.33, 0.305, 0),
    new THREE.BoxGeometry(0.2, 0.47, 1.36).translate(-1.34, 0.305, 0),
    new THREE.BoxGeometry(2.95, 0.07, 0.16).translate(0, 0.51, 0.56),
    new THREE.BoxGeometry(2.95, 0.07, 0.16).translate(0, 0.51, -0.56),
  ]);
  // trim line (HC): doors removed -> dark door apertures on both sides
  const aperture = (x0, x1, y0, y1, r = 0.07) => {
    const sh = new THREE.Shape();
    sh.moveTo(x0 + r, y0);
    sh.lineTo(x1 - r, y0);
    sh.quadraticCurveTo(x1, y0, x1, y0 + r);
    sh.lineTo(x1, y1 - r);
    sh.quadraticCurveTo(x1, y1, x1 - r, y1);
    sh.lineTo(x0 + r, y1);
    sh.quadraticCurveTo(x0, y1, x0, y1 - r);
    sh.lineTo(x0, y0 + r);
    sh.quadraticCurveTo(x0, y0, x0 + r, y0);
    return new THREE.ShapeGeometry(sh, 4);
  };
  const doorParts = [];
  for (const z of [0.874, -0.874]) {
    doorParts.push(aperture(-0.04, 0.9, 0.35, 0.9).translate(0, 0, z));
    doorParts.push(aperture(-0.9, -0.13, 0.37, 0.93).translate(0, 0, z));
  }
  const openings = mergeGeometries(doorParts);
  // opened bonnet (hinged at the windscreen base) and the engine bay seen when it is open
  const hood = new THREE.BoxGeometry(0.9, 0.035, 1.46).translate(0.45, 0, 0);
  const bay = new THREE.BoxGeometry(0.84, 0.02, 1.34).rotateZ(-0.159).translate(1.46, 0.845, 0);
  // "fiche suiveuse" (vehicle sheet) laid on the windscreen + coloured family strip
  const alpha = Math.atan2(-0.48, 0.7);
  const sheet = new THREE.BoxGeometry(0.4, 0.006, 0.3).rotateZ(alpha).translate(0.744, 1.14, 0.3);
  const tag = new THREE.BoxGeometry(0.09, 0.009, 0.3).rotateZ(alpha).translate(0.6, 1.235, 0.3);
  carGeoms = { body, glass, sill, headlights, taillights, pallet, stand, tag, openings, hood, bay, sheet };
  return carGeoms;
}

// ---------------------------------------------------------------- operator (stylised worker)
let opGeoms = null;
export function getOperatorGeometries() {
  if (opGeoms) return opGeoms;
  const leg = new THREE.CapsuleGeometry(0.075, 0.66, 4, 10).translate(0, -0.43, 0); // pivot at the hip
  const arm = new THREE.CapsuleGeometry(0.055, 0.48, 4, 10).translate(0, -0.3, 0); // pivot at the shoulder
  const torso = new THREE.CapsuleGeometry(0.19, 0.36, 6, 14).scale(1, 1, 0.72);
  // grey shoulder yoke of the plant jacket (navy body, grey upper band)
  const vest = new THREE.CapsuleGeometry(0.2, 0.06, 6, 14).scale(1.05, 0.95, 0.8);
  const hand = new THREE.SphereGeometry(0.058, 12, 10).translate(0, -0.6, 0); // white gloves
  const head = new THREE.SphereGeometry(0.115, 18, 14);
  const helmet = new THREE.SphereGeometry(0.13, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  const ring = new THREE.RingGeometry(0.42, 0.52, 40).rotateX(-Math.PI / 2);
  const bar = new THREE.PlaneGeometry(0.7, 0.085);
  const hair = new THREE.SphereGeometry(0.122, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2.1);
  opGeoms = { leg, arm, torso, vest, head, helmet: hair, ring, bar, hand };
  return opGeoms;
}
